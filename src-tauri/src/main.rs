#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::fs::File;
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{IpAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::webview::{DownloadEvent, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, State, Url, WebviewUrl};

struct RpiState {
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
    session_id: Mutex<String>,
    bin: Mutex<String>,
    workspace: Mutex<Option<String>>,
}

struct PtyState {
    master: Mutex<Option<Box<dyn portable_pty::MasterPty + Send>>>,
    writer: Mutex<Option<Box<dyn Write + Send>>>,
    child: Mutex<Option<Box<dyn portable_pty::Child + Send>>>,
}

#[derive(Default)]
struct NativeBrowserState {
    op: Mutex<()>,
    label: Mutex<Option<String>>,
    url: Mutex<String>,
    ua: Mutex<String>,
    bounds: Mutex<(f64, f64, f64, f64)>,
    hidden: Mutex<bool>,
    adblock: Mutex<bool>,
}

impl Default for PtyState {
    fn default() -> Self {
        Self {
            master: Mutex::new(None),
            writer: Mutex::new(None),
            child: Mutex::new(None),
        }
    }
}

impl Default for RpiState {
    fn default() -> Self {
        Self {
            child: Mutex::new(None),
            stdin: Mutex::new(None),
            session_id: Mutex::new(String::new()),
            bin: Mutex::new(String::new()),
            workspace: Mutex::new(None),
        }
    }
}

fn app_data(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn session_dir(app: &AppHandle) -> PathBuf {
    app_data(app).join("sessions")
}

fn find_session_file(root: &std::path::Path, id: &str) -> Option<PathBuf> {
    let suffix = format!("_{id}.jsonl");
    let mut best: Option<(u64, PathBuf)> = None;
    let entries = fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Some(found) = find_session_file(&path, id) {
                let size = fs::metadata(&found).map(|meta| meta.len()).unwrap_or(0);
                if best.as_ref().map_or(true, |(best_size, _)| size > *best_size) {
                    best = Some((size, found));
                }
            }
            continue;
        }
        let name = path.file_name().and_then(|value| value.to_str()).unwrap_or_default();
        if name.ends_with(&suffix) {
            let size = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
            if best.as_ref().map_or(true, |(best_size, _)| size > *best_size) {
                best = Some((size, path));
            }
        }
    }
    best.map(|(_, path)| path)
}

struct LaunchSpec {
    program: String,
    prefix: Vec<String>,
    display: String,
}

fn node_exe() -> String {
    std::env::var("PI_NODE").unwrap_or_else(|_| "node".to_string())
}

fn launch_for_path(path: &str) -> LaunchSpec {
    launch_for_path_with_node(path, None)
}

fn launch_for_path_with_node(path: &str, node_override: Option<&str>) -> LaunchSpec {
    let p = PathBuf::from(path);
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext == "js" || ext == "mjs" || ext == "cjs" {
        let program = node_override
            .map(|value| value.to_string())
            .unwrap_or_else(node_exe);
        LaunchSpec {
            program: program.clone(),
            prefix: vec![path.to_string()],
            display: format!("{program} {path}"),
        }
    } else if ext == "cmd" || ext == "bat" {
        LaunchSpec {
            program: "cmd".to_string(),
            prefix: vec!["/C".to_string(), format!("\"{}\"", path)],
            display: path.to_string(),
        }
    } else {
        LaunchSpec {
            program: path.to_string(),
            prefix: Vec::new(),
            display: path.to_string(),
        }
    }
}

fn official_pi_cli() -> Option<String> {
    if let Ok(p) = std::env::var("PI_CLI") {
        if PathBuf::from(&p).exists() {
            return Some(p);
        }
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        let p = PathBuf::from(appdata)
            .join("npm")
            .join("node_modules")
            .join("@earendil-works")
            .join("pi-coding-agent")
            .join("dist")
            .join("cli.js");
        if p.exists() {
            return Some(p.to_string_lossy().to_string());
        }
    }
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("node_modules")
        .join("@earendil-works")
        .join("pi-coding-agent")
        .join("dist")
        .join("cli.js");
    if dev.exists() {
        return Some(dev.to_string_lossy().to_string());
    }
    None
}

fn bundled_pi_runtime(app: &AppHandle) -> Option<(String, String)> {
    let mut roots = Vec::new();
    if let Ok(resource_dir) = app.path().resource_dir() {
        roots.push(resource_dir.clone());
        roots.push(resource_dir.join("resources"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            roots.push(parent.to_path_buf());
            roots.push(parent.join("resources"));
        }
    }
    roots.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources"));
    for root in roots {
        let node = root.join("pi-runtime").join("node").join("node.exe");
        let cli = root
            .join("pi-runtime")
            .join("pi")
            .join("node_modules")
            .join("@earendil-works")
            .join("pi-coding-agent")
            .join("dist")
            .join("cli.js");
        if node.is_file() && cli.is_file() {
            return Some((
                node.to_string_lossy().to_string(),
                cli.to_string_lossy().to_string(),
            ));
        }
    }
    None
}

fn configure_pi_command(cmd: &mut Command, launch: &LaunchSpec) {
    let Some(node_dir) = PathBuf::from(&launch.program).parent().map(|path| path.to_path_buf()) else {
        return;
    };
    if !node_dir.join("npm.cmd").is_file() {
        return;
    }
    let mut paths = vec![node_dir.clone()];
    if let Some(existing) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&existing));
    }
    if let Ok(joined) = std::env::join_paths(paths) {
        cmd.env("PATH", joined);
    }
}

fn resolve_launch(app: &AppHandle) -> LaunchSpec {
    if let Ok(p) = std::env::var("PI_CLI") {
        if PathBuf::from(&p).exists() {
            return launch_for_path(&p);
        }
    }
    let settings = app_data(app).join("settings.json");
    if let Ok(txt) = fs::read_to_string(&settings) {
        if let Ok(v) = serde_json::from_str::<Value>(&txt) {
            if let Some(p) = v.get("piPath").and_then(|x| x.as_str()) {
                if PathBuf::from(p).exists() {
                    return launch_for_path(p);
                }
            }
        }
    }
    if let Some((node, cli)) = bundled_pi_runtime(app) {
        return launch_for_path_with_node(&cli, Some(&node));
    }
    if let Some(p) = official_pi_cli() {
        return launch_for_path(&p);
    }
    // Legacy rpi path is only a fallback; the official pi CLI above wins.
    if let Ok(txt) = fs::read_to_string(&settings) {
        if let Ok(v) = serde_json::from_str::<Value>(&txt) {
            if let Some(p) = v.get("rpiPath").and_then(|x| x.as_str()) {
                if PathBuf::from(p).exists() {
                    return launch_for_path(p);
                }
            }
        }
    }
    launch_for_path("pi")
}

fn stop_inner(state: &RpiState) {
    if let Ok(mut guard) = state.stdin.lock() {
        let _ = guard.take();
    }
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[tauri::command]
fn rpi_info(app: AppHandle, state: State<'_, RpiState>) -> Value {
    let bin = state.bin.lock().map(|b| b.clone()).unwrap_or_default();
    let bin = if bin.is_empty() {
        resolve_launch(&app).display
    } else {
        bin
    };
    let session_id = state.session_id.lock().map(|s| s.clone()).unwrap_or_default();
    let workspace = state.workspace.lock().ok().and_then(|w| w.clone());
    let pid = state
        .child
        .lock()
        .ok()
        .and_then(|mut c| c.as_mut().map(|child| child.id()))
        .unwrap_or(0);
    json!({
        "bin": bin,
        "engine": "pi",
        "sessionId": session_id,
        "sessionDir": session_dir(&app).to_string_lossy(),
        "workspace": workspace,
        "pid": pid,
    })
}

#[tauri::command]
fn read_settings(app: AppHandle) -> Value {
    let path = app_data(&app).join("settings.json");
    fs::read_to_string(path)
        .ok()
        .and_then(|txt| serde_json::from_str::<Value>(&txt).ok())
        .unwrap_or_else(|| json!({}))
}

#[tauri::command]
fn save_settings(app: AppHandle, settings: Value) -> Result<(), String> {
    let dir = app_data(&app);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("settings.json");
    fs::write(
        path,
        serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}

fn personal_context_dir(app: &AppHandle) -> PathBuf {
    app_data(app).join("context")
}

#[tauri::command]
fn read_personal_context(app: AppHandle) -> Value {
    let dir = personal_context_dir(&app);
    let read = |name: &str| {
        fs::read_to_string(dir.join(name))
            .unwrap_or_default()
            .chars()
            .take(64_000)
            .collect::<String>()
    };
    json!({
        "memory": read("memory.md"),
        "soul": read("SOUL.md"),
        "dir": dir.to_string_lossy(),
    })
}

#[tauri::command]
fn save_personal_context(app: AppHandle, kind: String, content: String) -> Result<(), String> {
    let file = match kind.as_str() {
        "memory" => "memory.md",
        "soul" => "SOUL.md",
        _ => return Err("未知的个人上下文类型".to_string()),
    };
    let dir = personal_context_dir(&app);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join(file), content).map_err(|e| e.to_string())
}

fn models_config_path() -> PathBuf {
    PathBuf::from(home_dir())
        .join(".pi")
        .join("agent")
        .join("models.json")
}

fn pi_agent_config_path(kind: &str) -> Result<PathBuf, String> {
    let name = match kind {
        "settings" => "settings.json",
        "keybindings" => "keybindings.json",
        "mcp" => "mcp.json",
        _ => return Err("未知的 pi 配置文件类型".to_string()),
    };
    Ok(PathBuf::from(home_dir()).join(".pi").join("agent").join(name))
}

fn pi_prompt_path(kind: &str) -> Result<PathBuf, String> {
    let name = match kind {
        "system" => "SYSTEM.md",
        "append" => "APPEND_SYSTEM.md",
        _ => return Err("未知的系统提示词类型".to_string()),
    };
    Ok(PathBuf::from(home_dir()).join(".pi").join("agent").join(name))
}

#[tauri::command]
fn read_pi_prompt(kind: String) -> Result<Value, String> {
    let path = pi_prompt_path(&kind)?;
    Ok(json!({
        "kind": kind,
        "path": path.to_string_lossy(),
        "text": fs::read_to_string(&path).unwrap_or_default(),
        "exists": path.exists(),
    }))
}

#[tauri::command]
fn save_pi_prompt(kind: String, text: String) -> Result<Value, String> {
    let path = pi_prompt_path(&kind)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    if path.exists() {
        let backup = path.with_extension("md.bak");
        let _ = fs::copy(&path, backup);
    }
    fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(json!({ "path": path.to_string_lossy(), "kind": kind }))
}

#[tauri::command]
fn read_pi_config(kind: String) -> Result<Value, String> {
    let path = pi_agent_config_path(&kind)?;
    Ok(json!({
        "kind": kind,
        "path": path.to_string_lossy(),
        "text": fs::read_to_string(&path).unwrap_or_default(),
        "exists": path.exists(),
    }))
}

#[tauri::command]
fn save_pi_config(kind: String, text: String) -> Result<Value, String> {
    let path = pi_agent_config_path(&kind)?;
    let parsed: Value = serde_json::from_str(&text).map_err(|e| format!("JSON 语法错误：{e}"))?;
    if !parsed.is_object() {
        return Err("配置文件顶层必须是 JSON 对象".to_string());
    }
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    if path.exists() {
        let backup = path.with_extension("json.bak");
        let _ = fs::copy(&path, backup);
    }
    fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(json!({ "path": path.to_string_lossy(), "kind": kind }))
}

#[tauri::command]
fn save_pi_resource(
    kind: String,
    name: String,
    description: String,
    argument_hint: String,
    content: String,
) -> Result<Value, String> {
    let clean = name.trim().trim_end_matches(".md");
    if clean.is_empty()
        || clean == "."
        || clean == ".."
        || clean.contains("..")
        || !clean
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.'))
    {
        return Err("名称只能包含字母、数字、-、_ 和 .，且不能是路径".to_string());
    }
    let base = PathBuf::from(home_dir()).join(".pi").join("agent");
    let (dir, file) = match kind.as_str() {
        "prompt" => (base.join("prompts"), format!("{clean}.md")),
        "skill" => (base.join("skills").join(clean), "SKILL.md".to_string()),
        _ => return Err("未知的资源类型".to_string()),
    };
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let description = description.trim().replace(['\r', '\n'], " ");
    let hint = argument_hint.trim().replace(['\r', '\n'], " ");
    let quote = |value: &str| value.replace('\\', "\\\\").replace('"', "\\\"");
    let mut text = String::from("---\n");
    if kind == "skill" {
        text.push_str(&format!("name: {clean}\n"));
    }
    if !description.is_empty() {
        text.push_str(&format!("description: \"{}\"\n", quote(&description)));
    }
    if kind == "prompt" && !hint.is_empty() {
        text.push_str(&format!("argument-hint: \"{}\"\n", quote(&hint)));
    }
    text.push_str("---\n\n");
    text.push_str(content.trim());
    text.push('\n');
    let path = dir.join(file);
    fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(json!({ "path": path.to_string_lossy(), "kind": kind, "name": clean }))
}

#[tauri::command]
fn read_models_config() -> Value {
    let path = models_config_path();
    let text = fs::read_to_string(&path).unwrap_or_default();
    json!({
        "path": path.to_string_lossy(),
        "text": text,
        "exists": path.exists(),
    })
}

#[tauri::command]
fn save_models_config(text: String) -> Result<Value, String> {
    serde_json::from_str::<Value>(&text).map_err(|e| format!("JSON 语法错误：{e}"))?;
    let path = models_config_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    if path.exists() {
        let backup = path.with_extension("json.bak");
        let _ = fs::copy(&path, backup);
    }
    fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(json!({ "path": path.to_string_lossy() }))
}

fn resolve_config_secret(raw: &str) -> String {
    let value = raw.trim();
    if let Some(name) = value.strip_prefix("$ENV:") {
        return std::env::var(name.trim()).unwrap_or_default();
    }
    if value.starts_with("${") && value.ends_with('}') && value.len() > 3 {
        let name = &value[2..value.len() - 1];
        return std::env::var(name.trim()).unwrap_or_default();
    }
    value.to_string()
}

fn assistant_content(value: &Value) -> String {
    if let Some(text) = value.as_str() {
        return text.to_string();
    }
    if let Some(parts) = value.as_array() {
        return parts
            .iter()
            .filter_map(|part| {
                part.get("text")
                    .and_then(Value::as_str)
                    .or_else(|| part.get("content").and_then(Value::as_str))
            })
            .collect::<Vec<_>>()
            .join("");
    }
    String::new()
}

fn clean_enhanced_text(raw: &str) -> String {
    let mut text = raw.trim().to_string();
    if text.starts_with("```") {
        if let Some(line_end) = text.find('\n') {
            text = text[line_end + 1..].to_string();
        }
        if let Some(end) = text.rfind("```") {
            text.truncate(end);
        }
    }
    text.trim().trim_matches('"').trim().to_string()
}

fn fetch_provider_model_list(
    base_url: &str,
    api_key: &str,
    api: &str,
) -> Result<(String, Vec<Value>), String> {
    let root = base_url.trim().trim_end_matches('/');
    let endpoint = if root.ends_with("/models") {
        root.to_string()
    } else {
        format!("{root}/models")
    };
    let mut command = Command::new("curl");
    command.args(["-sS", "-L", "--max-time", "30", "-w", "\n%{http_code}"]);
    match api {
        "anthropic-messages" => {
            if !api_key.trim().is_empty() {
                command.args(["-H", &format!("x-api-key: {api_key}")]);
            }
            command.args(["-H", "anthropic-version: 2023-06-01", &endpoint]);
        }
        "google-generative-ai" => {
            command.args([
                "--get",
                "--data-urlencode",
                &format!("key={api_key}"),
                &endpoint,
            ]);
        }
        _ => {
            if !api_key.trim().is_empty() {
                command.args(["-H", &format!("Authorization: Bearer {api_key}")]);
            }
            command.arg(&endpoint);
        }
    }
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command
        .output()
        .map_err(|e| format!("启动模型列表请求失败：{e}"))?;
    let raw = String::from_utf8_lossy(&output.stdout).to_string();
    let (body, status) = raw
        .rsplit_once('\n')
        .map(|(body, code)| (body.to_string(), code.trim().to_string()))
        .unwrap_or((raw.clone(), String::new()));
    if !output.status.success() {
        return Err(format!(
            "模型列表请求失败（HTTP {status}）：{}",
            String::from_utf8_lossy(&output.stderr)
                .trim()
                .chars()
                .take(300)
                .collect::<String>()
        ));
    }
    let parsed: Value = serde_json::from_str(&body)
        .map_err(|_| format!("模型列表返回非 JSON：{}", body.chars().take(300).collect::<String>()))?;
    let mut models = Vec::new();
    let items = if api == "google-generative-ai" {
        parsed.get("models").and_then(Value::as_array)
    } else {
        parsed
            .get("data")
            .and_then(Value::as_array)
            .or_else(|| parsed.as_array())
    }
    .cloned()
    .unwrap_or_default();
    for item in items {
        let raw_id = item
            .get("id")
            .or_else(|| item.get("name"))
            .and_then(Value::as_str)
            .unwrap_or("");
        if raw_id.is_empty() {
            continue;
        }
        let id = if api == "google-generative-ai" {
            raw_id.strip_prefix("models/").unwrap_or(raw_id)
        } else {
            raw_id
        };
        let name = item
            .get("display_name")
            .or_else(|| item.get("displayName"))
            .or_else(|| item.get("name"))
            .and_then(Value::as_str)
            .filter(|value| *value != id)
            .unwrap_or(id);
        let context = item
            .get("context_length")
            .or_else(|| item.get("context_window"))
            .or_else(|| item.get("inputTokenLimit"))
            .or_else(|| item.pointer("/top_provider/context_length"))
            .and_then(Value::as_u64);
        let max_tokens = item
            .get("max_completion_tokens")
            .or_else(|| item.get("max_output_tokens"))
            .or_else(|| item.get("maxTokens"))
            .or_else(|| item.get("outputTokenLimit"))
            .or_else(|| item.pointer("/top_provider/max_completion_tokens"))
            .and_then(Value::as_u64);
        let reasoning = item
            .get("supports_reasoning")
            .and_then(Value::as_bool)
            .or_else(|| item.pointer("/capabilities/reasoning").and_then(Value::as_bool))
            .or_else(|| item.get("reasoning").and_then(Value::as_bool));
        let mut input = vec!["text".to_string()];
        if let Some(modalities) = item
            .pointer("/architecture/input_modalities")
            .and_then(Value::as_array)
        {
            if modalities.iter().any(|value| value.as_str() == Some("image")) {
                input.push("image".to_string());
            }
        } else if item.get("supports_vision").and_then(Value::as_bool) == Some(true) {
            input.push("image".to_string());
        }
        let mut entry = json!({ "id": id, "name": name, "input": input });
        if let Some(value) = context {
            entry["contextWindow"] = json!(value);
        }
        if let Some(value) = max_tokens {
            entry["maxTokens"] = json!(value);
        }
        if let Some(value) = reasoning {
            entry["reasoning"] = json!(value);
        }
        models.push(entry);
    }
    if models.is_empty() {
        return Err("Provider 没有返回可用模型".to_string());
    }
    Ok((api.to_string(), models))
}

#[tauri::command]
fn list_provider_models(base_url: String, api_key: String, api: String) -> Result<Value, String> {
    let requested = api.trim();
    if requested.is_empty() || requested == "auto" {
        let mut errors = Vec::new();
        for candidate in ["openai-completions", "anthropic-messages", "google-generative-ai"] {
            match fetch_provider_model_list(&base_url, &api_key, candidate) {
                Ok((resolved, models)) => {
                    return Ok(json!({ "api": resolved, "models": models }));
                }
                Err(error) => errors.push(format!("{candidate}: {error}")),
            }
        }
        return Err(format!("无法识别 Provider API：{}", errors.join("; ")));
    }
    let (resolved, models) = fetch_provider_model_list(&base_url, &api_key, requested)?;
    Ok(json!({ "api": resolved, "models": models }))
}

#[tauri::command]
fn enhance_prompt(
    provider: String,
    model_id: String,
    text: String,
    system_prompt: String,
) -> Result<Value, String> {
    if text.trim().is_empty() {
        return Err("草稿为空，无法增强".to_string());
    }
    let path = models_config_path();
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("读取 models.json 失败：{e}"))?;
    let config: Value =
        serde_json::from_str(&raw).map_err(|e| format!("models.json 语法错误：{e}"))?;
    let provider_config = config
        .get("providers")
        .and_then(|value| value.get(&provider))
        .ok_or_else(|| format!("找不到 Provider：{provider}"))?;
    let model_config = provider_config
        .get("models")
        .and_then(Value::as_array)
        .and_then(|models| {
            models.iter().find(|item| {
                item.get("id").and_then(Value::as_str) == Some(model_id.as_str())
            })
        });
    let api = model_config
        .and_then(|item| item.get("api").and_then(Value::as_str))
        .or_else(|| provider_config.get("api").and_then(Value::as_str))
        .unwrap_or("openai-completions");
    if !api.starts_with("openai-completions") {
        return Err(format!("当前增强仅支持 openai-completions，Provider API 为 {api}"));
    }
    let base_url = model_config
        .and_then(|item| item.get("baseUrl").and_then(Value::as_str))
        .or_else(|| provider_config.get("baseUrl").and_then(Value::as_str))
        .ok_or_else(|| format!("Provider {provider} 没有配置 baseUrl"))?;
    let api_key = model_config
        .and_then(|item| item.get("apiKey").and_then(Value::as_str))
        .or_else(|| provider_config.get("apiKey").and_then(Value::as_str))
        .map(resolve_config_secret)
        .unwrap_or_default();
    if api_key.is_empty() {
        return Err(format!("Provider {provider} 没有可用的 apiKey"));
    }
    let endpoint = {
        let base = base_url.trim().trim_end_matches('/');
        if base.ends_with("/chat/completions") {
            base.to_string()
        } else {
            format!("{base}/chat/completions")
        }
    };
    let prompt = if system_prompt.trim().is_empty() {
        "Rewrite the user's draft into a clearer, more executable prompt. Output only the rewritten prompt, without explanations or code fences."
    } else {
        system_prompt.trim()
    };
    let payload = json!({
        "model": model_id,
        "messages": [
            { "role": "system", "content": prompt },
            { "role": "user", "content": format!("Draft:\n{}", text.trim()) }
        ],
        "max_tokens": 2048,
        "stream": false
    });
    let body = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
    let mut cmd = Command::new("curl");
    cmd.args([
        "-sS",
        "-L",
        "--max-time",
        "60",
        "-X",
        "POST",
        "-H",
        "Content-Type: application/json",
        "-H",
        &format!("Authorization: Bearer {api_key}"),
        "--data-binary",
        "@-",
        "-w",
        "\n%{http_code}",
        &endpoint,
    ]);
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd.spawn().map_err(|e| format!("运行 curl 失败：{e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(body.as_bytes())
            .map_err(|e| format!("写入增强请求失败：{e}"))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|e| format!("等待增强请求失败：{e}"))?;
    let raw_output = String::from_utf8_lossy(&output.stdout).to_string();
    let (response_body, status_code) = raw_output
        .rsplit_once('\n')
        .map(|(body, code)| (body.to_string(), code.trim().to_string()))
        .unwrap_or((raw_output.clone(), String::new()));
    if !output.status.success() {
        let detail = if response_body.trim().is_empty() {
            String::from_utf8_lossy(&output.stderr).to_string()
        } else {
            response_body.clone()
        };
        return Err(format!(
            "增强请求失败（HTTP {status_code}）：{}",
            detail.chars().take(500).collect::<String>()
        ));
    }
    let result: Value = serde_json::from_str(&response_body)
        .map_err(|_| format!("模型返回非 JSON：{}", response_body.chars().take(300).collect::<String>()))?;
    if let Some(error) = result.get("error") {
        return Err(format!("模型返回错误：{}", error.to_string().chars().take(500).collect::<String>()));
    }
    let content = result
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|choices| choices.first())
        .and_then(|choice| choice.get("message"))
        .and_then(|message| message.get("content"))
        .map(assistant_content)
        .unwrap_or_default();
    let cleaned = clean_enhanced_text(&content);
    if cleaned.is_empty() {
        return Err("模型返回了空内容".to_string());
    }
    Ok(json!({
        "text": cleaned,
        "provider": provider,
        "model": model_id,
        "httpStatus": status_code,
    }))
}

fn pi_package_root() -> Option<PathBuf> {
    let cli = official_pi_cli()?;
    let path = PathBuf::from(cli);
    // <package>/dist/cli.js -> <package>
    path.parent()?.parent().map(|p| p.to_path_buf())
}

fn builtin_extension(name: &str) -> Option<PathBuf> {
    let p = pi_package_root()?
        .join("examples")
        .join("extensions")
        .join(name)
        .join("index.ts");
    p.exists().then_some(p)
}

fn seed_pi_examples() {
    let Ok(home) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) else {
        return;
    };
    let Some(root) = pi_package_root() else {
        return;
    };
    let agent_dir = PathBuf::from(&home).join(".pi").join("agent").join("agents");
    let prompt_dir = PathBuf::from(&home).join(".pi").join("agent").join("prompts");
    let _ = fs::create_dir_all(&agent_dir);
    let _ = fs::create_dir_all(&prompt_dir);

    let agent_src = root.join("examples").join("extensions").join("subagent").join("agents");
    if let Ok(entries) = fs::read_dir(agent_src) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let dest = agent_dir.join(entry.file_name());
            if !dest.exists() {
                let _ = fs::copy(&path, &dest);
                if let Ok(text) = fs::read_to_string(&dest) {
                    let cleaned: String = text
                        .lines()
                        .filter(|line| !line.trim_start().starts_with("model:"))
                        .collect::<Vec<_>>()
                        .join("\n");
                    let _ = fs::write(&dest, cleaned);
                }
            }
        }
    }

    let prompt_src = root.join("examples").join("extensions").join("subagent").join("prompts");
    if let Ok(entries) = fs::read_dir(prompt_src) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let dest = prompt_dir.join(entry.file_name());
            if !dest.exists() {
                let _ = fs::copy(&path, &dest);
            }
        }
    }
}

fn add_builtin_extensions(cmd: &mut Command) {
    for name in ["plan-mode", "subagent"] {
        if let Some(ext) = builtin_extension(name) {
            cmd.arg("--extension").arg(ext);
        }
    }
    if let Some(ext) = ensure_web_tools_extension() {
        cmd.arg("--extension").arg(ext);
    }
}

fn ensure_web_tools_extension() -> Option<PathBuf> {
    let root = pi_package_root()?;
    let dir = root.join(".pi-agent-extensions");
    let path = dir.join("web-tools.mjs");
    let source = include_str!("../resources/extensions/web-tools.mjs");
    let existing = fs::read_to_string(&path).ok();
    if existing.as_deref() != Some(source) {
        if fs::create_dir_all(&dir).is_err() {
            return None;
        }
        if fs::write(&path, source).is_err() {
            return None;
        }
    }
    path.exists().then_some(path)
}

fn browser_system_prompt(app: &AppHandle) -> Option<PathBuf> {
    let dir = app_data(app);
    let path = dir.join("browser-instructions.md");
    let mut text = String::from("Desktop host: this session runs inside PI Agent, which has an in-app browser tool. \
When the user asks to open, read, summarize or look at a website, the desktop host automatically fetches the page and appends a block beginning with [网页正文]. Use that block directly to answer; do not claim that you have no web browsing tool. \
If the user asks to open or show a website without needing its contents, return a normal Markdown link (for example [打开网页](https://example.com)) or the URL, and let the user open it in the in-app browser. \
Do not launch cmd.exe start, PowerShell Start-Process, xdg-open, open, or another OS browser command for a web URL unless the user explicitly asks for the system browser. \
The in-app browser supports tabs and keyboard shortcuts; local development URLs are welcome.");
    let context = personal_context_dir(app);
    let soul = fs::read_to_string(context.join("SOUL.md")).unwrap_or_default();
    let memory = fs::read_to_string(context.join("memory.md")).unwrap_or_default();
    if !soul.trim().is_empty() {
        text.push_str("\n\n# Persona (SOUL.md)\n\n");
        text.push_str(soul.trim());
    }
    if !memory.trim().is_empty() {
        text.push_str("\n\n# Persistent memory\n\n");
        text.push_str(memory.trim());
        text.push_str("\n\nUse this memory when it is relevant. Do not mention the memory file to the user unless asked.");
    }
    if !path.exists() || fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
        let _ = fs::create_dir_all(&dir);
        let _ = fs::write(&path, &text);
    }
    path.exists().then_some(path)
}

#[tauri::command]
fn rpi_start(
    app: AppHandle,
    state: State<'_, RpiState>,
    session_id: String,
    model: Option<String>,
    workspace: Option<String>,
    fork_from: Option<String>,
) -> Result<Value, String> {
    stop_inner(&state);
    seed_pi_examples();

    let launch = resolve_launch(&app);
    let dir = session_dir(&app);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let workspace = workspace
        .filter(|w| !w.trim().is_empty())
        .or_else(|| std::env::current_dir().ok().map(|p| p.to_string_lossy().into_owned()));

    let mut cmd = Command::new(&launch.program);
    configure_pi_command(&mut cmd, &launch);
    cmd.args(&launch.prefix);
    add_builtin_extensions(&mut cmd);
    if let Some(prompt) = browser_system_prompt(&app) {
        cmd.arg("--append-system-prompt").arg(prompt);
    }
    cmd.arg("--mode")
        .arg("rpc")
        .arg("--session-dir")
        .arg(&dir);
    if let Some(source) = fork_from.as_ref().filter(|s| !s.trim().is_empty()) {
        cmd.arg("--fork").arg(source);
        cmd.arg("--session-id").arg(&session_id);
    } else if let Some(existing) = find_session_file(&dir, &session_id) {
        // `--session-id` only resumes a session whose stored cwd matches the
        // current process cwd. Open the JSONL by path so sessions survive a
        // workspace/shortcut cwd change and duplicate-ID edge cases.
        cmd.arg("--session").arg(existing);
    } else {
        cmd.arg("--session-id").arg(&session_id);
    }
    if let Some(m) = model.as_ref().filter(|m| !m.trim().is_empty()) {
        cmd.arg("--model").arg(m);
    }
    if let Some(ws) = workspace.as_ref() {
        cmd.current_dir(ws);
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 pi（{}）：{e}", launch.display))?;
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "无法连接 rpi stdin".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法连接 rpi stdout".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "无法连接 rpi stderr".to_string())?;
    let pid = child.id();

    if let Ok(mut guard) = state.stdin.lock() {
        *guard = Some(stdin);
    }
    if let Ok(mut guard) = state.child.lock() {
        *guard = Some(child);
    }
    if let Ok(mut guard) = state.session_id.lock() {
        *guard = session_id.clone();
    }
    if let Ok(mut guard) = state.bin.lock() {
        *guard = launch.display.clone();
    }
    if let Ok(mut guard) = state.workspace.lock() {
        *guard = workspace.clone();
    }

    let app_out = app.clone();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().flatten() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            match serde_json::from_str::<Value>(trimmed) {
                Ok(value) => {
                    let _ = app_out.emit("rpi-event", value);
                }
                Err(_) => {
                    let _ = app_out.emit("rpi-log", json!({"stream": "stdout", "line": trimmed}));
                }
            }
        }
        let _ = app_out.emit("rpi-exit", json!({"reason": "stdout closed"}));
    });

    let app_err = app.clone();
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines().flatten() {
            if !line.trim().is_empty() {
                let _ = app_err.emit("rpi-log", json!({"stream": "stderr", "line": line}));
            }
        }
    });

    Ok(json!({
        "pid": pid,
        "bin": launch.display,
        "sessionId": session_id,
        "sessionDir": dir.to_string_lossy(),
        "workspace": workspace,
    }))
}

#[tauri::command]
fn rpi_send(state: State<'_, RpiState>, cmd: Value) -> Result<(), String> {
    let line = serde_json::to_string(&cmd).map_err(|e| e.to_string())?;
    let mut guard = state.stdin.lock().map_err(|e| e.to_string())?;
    let stdin = guard.as_mut().ok_or_else(|| "rpi 未运行".to_string())?;
    stdin
        .write_all(line.as_bytes())
        .and_then(|_| stdin.write_all(b"\n"))
        .and_then(|_| stdin.flush())
        .map_err(|e| format!("写入 rpi 失败：{e}"))
}

#[tauri::command]
fn rpi_stop(state: State<'_, RpiState>) -> bool {
    stop_inner(&state);
    true
}

#[derive(Serialize)]
struct DirEntry {
    name: String,
    path: String,
    is_dir: bool,
    is_symlink: bool,
    error: Option<String>,
}

#[tauri::command]
fn home_dir() -> String {
    std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| "C:\\".to_string())
}

#[tauri::command]
fn pick_folder() -> Option<String> {
    rfd::FileDialog::new()
        .set_title("选择工作区")
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn pick_session_file() -> Option<String> {
    rfd::FileDialog::new()
        .set_title("选择 Pi 会话文件")
        .add_filter("Pi session", &["jsonl"])
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn export_session_jsonl(source: String) -> Result<Option<String>, String> {
    let source_path = PathBuf::from(&source);
    if !source_path.exists() {
        return Err(format!("会话文件不存在：{source}"));
    }
    let name = source_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("pi-session.jsonl");
    let Some(target) = rfd::FileDialog::new()
        .set_title("导出 Pi 会话 JSONL")
        .set_file_name(name)
        .add_filter("Pi session", &["jsonl"])
        .save_file()
    else {
        return Ok(None);
    };
    fs::copy(&source_path, &target).map_err(|e| format!("复制会话文件失败：{e}"))?;
    Ok(Some(target.to_string_lossy().to_string()))
}

#[tauri::command]
fn export_markdown(content: String, suggested_name: Option<String>) -> Result<Option<String>, String> {
    let name = suggested_name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or("pi-conversation.md");
    let name = if name.to_ascii_lowercase().ends_with(".md") {
        name.to_string()
    } else {
        format!("{name}.md")
    };
    let Some(target) = rfd::FileDialog::new()
        .set_title("导出对话 Markdown")
        .set_file_name(name)
        .add_filter("Markdown", &["md"])
        .save_file()
    else {
        return Ok(None);
    };
    fs::write(&target, content).map_err(|e| format!("写入 Markdown 失败：{e}"))?;
    Ok(Some(target.to_string_lossy().to_string()))
}

#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("路径不存在：{path}"));
    }
    #[cfg(windows)]
    {
        // `explorer /select,...` must be launched through PowerShell from a GUI
        // process; spawning explorer directly silently does nothing.
        let normalized = target.to_string_lossy().replace('/', "\\");
        let escaped = normalized.replace('\'', "''");
        let script = format!(
            "Start-Process -FilePath explorer.exe -ArgumentList '/select,\"{escaped}\"'"
        );
        Command::new("powershell.exe")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script])
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        Err("reveal_path is only implemented on Windows".to_string())
    }
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    let is_url = path.starts_with("http://") || path.starts_with("https://");
    let file_url = path.starts_with("file://");
    let target = if file_url {
        path.trim_start_matches("file://").trim_start_matches('/').to_string()
    } else {
        path.clone()
    };
    if !is_url && !PathBuf::from(&target).exists() {
        return Err(format!("路径不存在：{target}"));
    }
    #[cfg(windows)]
    {
        Command::new("cmd")
            .args(["/C", "start", ""])
            .arg(&target)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    {
        Command::new("xdg-open")
            .arg(&target)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn run_git(path: &str, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(path).args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd.output().map_err(|e| format!("运行 git 失败：{e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

#[tauri::command]
fn git_status(path: String) -> Result<Value, String> {
    let root = PathBuf::from(&path);
    if !root.is_dir() {
        return Err(format!("不是目录：{path}"));
    }
    let branch = run_git(&path, &["branch", "--show-current"]).unwrap_or_default().trim().to_string();
    let porcelain = match run_git(&path, &["status", "--porcelain=v1", "-uall"]) {
        Ok(text) => text,
        Err(err) => return Ok(json!({ "isRepo": false, "branch": "", "files": [], "error": err })),
    };
    let mut files = Vec::new();
    for line in porcelain.lines() {
        if line.len() < 4 {
            continue;
        }
        let index = &line[0..1];
        let worktree = &line[1..2];
        let mut rel = line[3..].to_string();
        if let Some((_, next)) = rel.split_once(" -> ") {
            rel = next.to_string();
        }
        rel = rel.trim_matches('"').replace('\\', "/");
        let status = if index == "?" {
            "untracked"
        } else if index == "A" {
            "added"
        } else if index == "D" || worktree == "D" {
            "deleted"
        } else if index == "R" {
            "renamed"
        } else if index != " " || worktree != " " {
            "modified"
        } else {
            "clean"
        };
        files.push(json!({
            "path": rel,
            "status": status,
            "index": index,
            "worktree": worktree,
        }));
    }
    Ok(json!({ "isRepo": true, "branch": branch, "files": files }))
}

#[tauri::command]
fn git_diff(path: String, file: String) -> Result<Value, String> {
    let mut parts = Vec::new();
    if let Ok(diff) = run_git(&path, &["diff", "--no-color", "--", &file]) {
        if !diff.trim().is_empty() {
            parts.push(diff);
        }
    }
    if let Ok(diff) = run_git(&path, &["diff", "--cached", "--no-color", "--", &file]) {
        if !diff.trim().is_empty() {
            parts.push(diff);
        }
    }
    if parts.is_empty() {
        let target = PathBuf::from(&path).join(&file);
        if let Ok(text) = fs::read_to_string(&target) {
            let added = text.lines().map(|line| format!("+{line}")).collect::<Vec<_>>().join("\n");
            parts.push(format!("--- /dev/null\n+++ b/{file}\n{added}"));
        }
    }
    Ok(json!({ "path": file, "diff": parts.join("\n") }))
}

#[tauri::command]
fn git_worktrees(path: String) -> Result<Value, String> {
    let raw = run_git(&path, &["worktree", "list", "--porcelain"])?;
    let mut worktrees = Vec::new();
    let mut current: Option<Value> = None;
    for line in raw.lines() {
        if let Some(value) = line.strip_prefix("worktree ") {
            if let Some(previous) = current.take() {
                worktrees.push(previous);
            }
            current = Some(json!({ "path": value, "head": "", "branch": "", "detached": false, "bare": false }));
        } else if let Some(value) = line.strip_prefix("HEAD ") {
            if let Some(item) = current.as_mut() {
                item["head"] = json!(value);
            }
        } else if let Some(value) = line.strip_prefix("branch ") {
            if let Some(item) = current.as_mut() {
                item["branch"] = json!(value.trim_start_matches("refs/heads/"));
            }
        } else if line == "detached" {
            if let Some(item) = current.as_mut() {
                item["detached"] = json!(true);
            }
        } else if line == "bare" {
            if let Some(item) = current.as_mut() {
                item["bare"] = json!(true);
            }
        }
    }
    if let Some(last) = current {
        worktrees.push(last);
    }
    Ok(json!({ "repo": path, "worktrees": worktrees }))
}

#[tauri::command]
fn git_branches(path: String) -> Result<Value, String> {
    let raw = run_git(&path, &["branch", "--format=%(refname:short)"])?;
    let branches = raw
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(ToString::to_string)
        .collect::<Vec<_>>();
    Ok(json!({ "branches": branches }))
}

#[tauri::command]
fn git_worktree_add(
    path: String,
    target: String,
    branch: String,
    create_branch: bool,
) -> Result<Value, String> {
    let target = target.trim();
    let branch = branch.trim();
    if target.is_empty() {
        return Err("工作树目录不能为空".to_string());
    }
    if !create_branch && branch.is_empty() {
        return Err("选择已有分支或创建新分支".to_string());
    }
    if create_branch && branch.is_empty() {
        return Err("新分支名不能为空".to_string());
    }
    let out = if create_branch {
        run_git(&path, &["worktree", "add", "-b", branch, target])?
    } else {
        run_git(&path, &["worktree", "add", target, branch])?
    };
    Ok(json!({ "output": out.trim(), "target": target, "branch": branch }))
}

#[tauri::command]
fn git_worktree_remove(path: String, target: String, force: bool) -> Result<Value, String> {
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push(target.trim());
    let out = run_git(&path, &args)?;
    Ok(json!({ "output": out.trim(), "target": target }))
}

#[tauri::command]
fn read_project_instructions(path: String) -> Result<String, String> {
    let root = PathBuf::from(&path);
    for name in ["AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"] {
        let file = root.join(name);
        if file.is_file() {
            return fs::read_to_string(&file).map_err(|e| e.to_string());
        }
    }
    Ok(String::new())
}

#[tauri::command]
fn write_project_instructions(path: String, content: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    if !root.is_dir() {
        return Err(format!("项目目录不存在：{path}"));
    }
    fs::write(root.join("AGENTS.md"), content).map_err(|e| e.to_string())
}

// ---------- local preview server (PDF range streaming) ----------

struct PreviewServer {
    port: u16,
    files: Arc<Mutex<HashMap<String, PathBuf>>>,
}

static PREVIEW_SERVER: OnceLock<PreviewServer> = OnceLock::new();
static PREVIEW_TOKEN_COUNTER: AtomicU64 = AtomicU64::new(1);

fn preview_content_type(path: &PathBuf) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "pdf" => "application/pdf",
        "epub" => "application/epub+zip",
        "djvu" | "djv" => "image/vnd.djvu",
        "tif" | "tiff" => "image/tiff",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "html" | "htm" => "text/html; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn new_preview_token() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let sequence = PREVIEW_TOKEN_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{nanos:x}{sequence:x}{:x}", std::process::id())
}

fn preview_server() -> Result<&'static PreviewServer, String> {
    if let Some(server) = PREVIEW_SERVER.get() {
        return Ok(server);
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|e| format!("启动预览服务失败：{e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("读取预览端口失败：{e}"))?
        .port();
    let files: Arc<Mutex<HashMap<String, PathBuf>>> = Arc::new(Mutex::new(HashMap::new()));
    let files_for_server = files.clone();
    let _ = PREVIEW_SERVER.set(PreviewServer { port, files });
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { continue };
            let files = files_for_server.clone();
            thread::spawn(move || {
                let _ = handle_preview_stream(stream, &files);
            });
        }
    });
    PREVIEW_SERVER
        .get()
        .ok_or_else(|| "预览服务初始化失败".to_string())
}

fn preview_file_url(path: &PathBuf) -> Result<String, String> {
    let server = preview_server()?;
    let token = new_preview_token();
    server
        .files
        .lock()
        .map_err(|_| "预览文件表锁失败".to_string())?
        .insert(token.clone(), path.clone());
    Ok(format!("http://127.0.0.1:{}/p/{token}", server.port))
}

fn seven_zip_binary() -> Option<String> {
    let candidates = [
        r"C:\Program Files\7-Zip\7z.exe",
        r"C:\Program Files (x86)\7-Zip\7z.exe",
    ];
    for candidate in candidates {
        if PathBuf::from(candidate).exists() {
            return Some(candidate.to_string());
        }
    }
    Command::new("7z")
        .arg("i")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .ok()
        .filter(|status| status.success())
        .map(|_| "7z".to_string())
}

fn archive_preview_root() -> PathBuf {
    std::env::temp_dir().join("pi-agent-archive-preview")
}

fn extract_archive(path: &PathBuf) -> Result<PathBuf, String> {
    let metadata = fs::metadata(path).map_err(|e| format!("无法读取归档：{e}"))?;
    if metadata.len() > 512 * 1024 * 1024 {
        return Err("归档超过 512 MB 预览上限".to_string());
    }
    let seven_zip = seven_zip_binary().ok_or_else(|| {
        "未找到 7-Zip，无法解压该归档（请安装 7-Zip，或把它加入 PATH）".to_string()
    })?;
    let cache_root = archive_preview_root();
    fs::create_dir_all(&cache_root).map_err(|e| format!("创建归档缓存失败：{e}"))?;
    let destination = cache_root.join(new_preview_token());
    fs::create_dir_all(&destination).map_err(|e| format!("创建解压目录失败：{e}"))?;
    let output_dir = format!("-o{}", destination.display());
    let mut command = Command::new(&seven_zip);
    command.args([
        "x",
        "-y",
        "-p",
        "-bd",
        "-bso0",
        "-bsp0",
        &output_dir,
        &path.to_string_lossy(),
    ]);
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command
        .output()
        .map_err(|e| format!("启动 7-Zip 失败：{e}"))?;
    if !output.status.success() {
        let _ = fs::remove_dir_all(&destination);
        let detail = String::from_utf8_lossy(&output.stderr)
            .trim()
            .to_string()
            .chars()
            .take(500)
            .collect::<String>();
        return Err(if detail.is_empty() {
            "解压归档失败（可能已加密或格式不受支持）".to_string()
        } else {
            format!("解压归档失败：{detail}")
        });
    }
    Ok(destination)
}

#[tauri::command]
fn cleanup_preview_dir(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    let root = archive_preview_root();
    let target_canonical = target.canonicalize().map_err(|e| e.to_string())?;
    let root_canonical = root.canonicalize().map_err(|e| e.to_string())?;
    if target_canonical == root_canonical || !target_canonical.starts_with(&root_canonical) {
        return Err("拒绝清理非预览目录".to_string());
    }
    fs::remove_dir_all(target_canonical).map_err(|e| e.to_string())
}

fn parse_byte_range(raw: &str, length: u64) -> Option<(u64, u64)> {
    let value = raw.trim().strip_prefix("bytes=")?;
    let (first, last) = value.split_once('-')?;
    let start = first.trim().parse::<u64>().ok()?;
    if start >= length {
        return None;
    }
    let end = if last.trim().is_empty() {
        length - 1
    } else {
        last.trim().parse::<u64>().ok()?.min(length - 1)
    };
    (start <= end).then_some((start, end))
}

fn write_preview_error(stream: &mut TcpStream, status: &str, message: &str) {
    let body = message.as_bytes();
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, If-Range\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        message
    );
}

const PREVIEW_CORS_HEADERS: &str = "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, If-Range\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n";

fn handle_preview_stream(
    mut stream: TcpStream,
    files: &Arc<Mutex<HashMap<String, PathBuf>>>,
) -> std::io::Result<()> {
    stream.set_read_timeout(Some(std::time::Duration::from_secs(15)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    let mut range_header = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            break;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            if name.eq_ignore_ascii_case("range") {
                range_header = Some(value.trim().to_string());
            }
        }
    }
    if method == "OPTIONS" {
        let _ = write!(
            stream,
            "HTTP/1.1 204 No Content\r\n{PREVIEW_CORS_HEADERS}Content-Length: 0\r\nConnection: close\r\n\r\n"
        );
        return Ok(());
    }
    if method != "GET" && method != "HEAD" {
        write_preview_error(&mut stream, "405 Method Not Allowed", "Method not allowed");
        return Ok(());
    }
    let token = target
        .split('?')
        .next()
        .unwrap_or("")
        .strip_prefix("/p/")
        .unwrap_or("");
    let Some(path) = files.lock().ok().and_then(|guard| guard.get(token).cloned()) else {
        write_preview_error(&mut stream, "404 Not Found", "Preview file not found");
        return Ok(());
    };
    let Ok(metadata) = fs::metadata(&path) else {
        write_preview_error(&mut stream, "404 Not Found", "File not found");
        return Ok(());
    };
    if !metadata.is_file() {
        write_preview_error(&mut stream, "404 Not Found", "Not a file");
        return Ok(());
    }
    let length = metadata.len();
    let (start, end, partial) = match range_header.as_deref() {
        Some(raw) => match parse_byte_range(raw, length) {
            Some(range) => (range.0, range.1, true),
            None => {
                let _ = write!(
                    stream,
                    "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{length}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
                return Ok(());
            }
        },
        None => (0, length.saturating_sub(1), false),
    };
    let content_length = if length == 0 { 0 } else { end - start + 1 };
    let status = if partial { "206 Partial Content" } else { "200 OK" };
    let mut headers = format!(
        "HTTP/1.1 {status}\r\n{PREVIEW_CORS_HEADERS}Content-Type: {}\r\nContent-Length: {content_length}\r\nAccept-Ranges: bytes\r\nContent-Disposition: inline\r\nCache-Control: no-store\r\nConnection: close\r\n",
        preview_content_type(&path)
    );
    if partial {
        headers.push_str(&format!("Content-Range: bytes {start}-{end}/{length}\r\n"));
    }
    headers.push_str("\r\n");
    stream.write_all(headers.as_bytes())?;
    if method == "HEAD" || content_length == 0 {
        return Ok(());
    }
    let mut file = File::open(&path)?;
    file.seek(SeekFrom::Start(start))?;
    let mut limited = file.take(content_length);
    std::io::copy(&mut limited, &mut stream)?;
    Ok(())
}

fn cell_to_string(cell: calamine::Data) -> String {
    use calamine::Data;
    match cell {
        Data::Empty => String::new(),
        Data::String(value) => value,
        Data::Float(value) => {
            if value.fract() == 0.0 {
                format!("{value:.0}")
            } else {
                value.to_string()
            }
        }
        Data::Int(value) => value.to_string(),
        Data::Bool(value) => if value { "TRUE" } else { "FALSE" }.to_string(),
        Data::DateTime(value) => value.to_string(),
        Data::DateTimeIso(value) => value,
        Data::DurationIso(value) => value,
        Data::Error(value) => format!("#{value:?}"),
    }
}

fn preview_sheet_workbook(path: &PathBuf) -> Result<Value, String> {
    use calamine::Reader;
    let mut workbook = calamine::open_workbook_auto(path)
        .map_err(|e| format!("无法读取表格：{e}"))?;
    let mut sheets = Vec::new();
    let names = workbook.sheet_names().to_owned();
    for name in names.iter().take(12) {
        let range = match workbook.worksheet_range(name) {
            Ok(range) => range,
            Err(_) => continue,
        };
        let total_rows = range.height();
        let total_cols = range.width();
        let max_rows = 800usize.min(total_rows);
        let max_cols = 60usize.min(total_cols);
        let mut rows = Vec::with_capacity(max_rows);
        for row in range.rows().take(max_rows) {
            rows.push(
                row.iter()
                    .take(max_cols)
                    .map(|cell| cell_to_string(cell.clone()))
                    .collect::<Vec<_>>(),
            );
        }
        sheets.push(json!({
            "name": name,
            "rows": rows,
            "rowCount": total_rows,
            "colCount": total_cols,
            "truncated": total_rows > max_rows || total_cols > max_cols,
        }));
    }
    Ok(json!({
        "kind": "sheet",
        "sheets": sheets,
        "sheetCount": names.len(),
        "truncatedSheets": names.len() > 12,
    }))
}

fn xml_text(reader: &mut quick_xml::Reader<&[u8]>, wanted: &str) -> Result<Vec<String>, String> {
    use quick_xml::events::Event;
    let mut in_text = false;
    let mut paragraph = String::new();
    let mut paragraphs = Vec::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(event)) => {
                if event.name().local_name().as_ref() == wanted {
                    in_text = true;
                }
            }
            Ok(Event::Empty(event)) => {
                if event.name().local_name().as_ref() == "br" {
                    paragraph.push(' ');
                }
            }
            Ok(Event::Text(event)) => {
                if in_text {
                    paragraph.push_str(event.as_ref());
                }
            }
            Ok(Event::End(event)) => {
                if event.name().local_name().as_ref() == wanted {
                    in_text = false;
                } else if event.name().local_name().as_ref() == "p" {
                    let line = paragraph.trim().to_string();
                    if !line.is_empty() {
                        paragraphs.push(line);
                    }
                    paragraph.clear();
                }
            }
            Ok(Event::Eof) => break,
            Err(error) => return Err(format!("XML 解析失败：{error}")),
            _ => {}
        }
    }
    let tail = paragraph.trim().to_string();
    if !tail.is_empty() {
        paragraphs.push(tail);
    }
    Ok(paragraphs)
}

fn preview_pptx(path: &PathBuf) -> Result<Value, String> {
    use std::io::Read as _;
    let file = File::open(path).map_err(|e| format!("无法打开 PPTX：{e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("无法读取 PPTX 容器：{e}"))?;
    let mut slide_names: Vec<String> = archive
        .file_names()
        .filter_map(|name| name.ok().map(|value| value.into_owned()))
        .filter(|name| name.starts_with("ppt/slides/slide") && name.ends_with(".xml"))
        .collect();
    slide_names.sort_by_key(|name| {
        name.trim_start_matches("ppt/slides/slide")
            .trim_end_matches(".xml")
            .parse::<usize>()
            .unwrap_or(usize::MAX)
    });
    let total = slide_names.len();
    let mut slides = Vec::new();
    for (index, name) in slide_names.iter().take(120).enumerate() {
        let mut file = archive.by_name(name).map_err(|e| e.to_string())?;
        let mut xml = String::new();
        file.read_to_string(&mut xml).map_err(|e| e.to_string())?;
        let mut reader = quick_xml::Reader::from_str(&xml);
        reader.config_mut().trim_text(true);
        let paragraphs = xml_text(&mut reader, "t").unwrap_or_default();
        let title = paragraphs.first().cloned().unwrap_or_else(|| format!("幻灯片 {}", index + 1));
        let body = paragraphs.into_iter().skip(1).collect::<Vec<_>>().join("\n");
        slides.push(json!({
            "index": index + 1,
            "title": title,
            "body": body,
        }));
    }
    Ok(json!({
        "kind": "deck",
        "slides": slides,
        "slideCount": total,
        "truncated": total > slides.len(),
    }))
}

fn preview_odt(path: &PathBuf) -> Result<Value, String> {
    use std::io::Read as _;
    let file = File::open(path).map_err(|e| format!("无法打开 ODT：{e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("无法读取 ODT 容器：{e}"))?;
    let mut file = archive
        .by_name("content.xml")
        .map_err(|_| "ODT 缺少 content.xml".to_string())?;
    let mut xml = String::new();
    file.read_to_string(&mut xml).map_err(|e| e.to_string())?;
    let mut reader = quick_xml::Reader::from_str(&xml);
    reader.config_mut().trim_text(true);
    let mut paragraphs = xml_text(&mut reader, "p")?;
    paragraphs.truncate(2000);
    let text = paragraphs.join("\n\n");
    Ok(json!({
        "kind": "document",
        "paragraphs": paragraphs,
        "text": text,
        "size": xml.len(),
    }))
}

fn preview_docx(path: &PathBuf) -> Result<Value, String> {
    use std::io::Read as _;
    let file = File::open(path).map_err(|e| format!("无法打开 DOCX：{e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("无法读取 DOCX 容器：{e}"))?;
    let mut file = archive
        .by_name("word/document.xml")
        .map_err(|_| "DOCX 缺少 word/document.xml".to_string())?;
    let mut xml = String::new();
    file.read_to_string(&mut xml).map_err(|e| e.to_string())?;
    let mut reader = quick_xml::Reader::from_str(&xml);
    reader.config_mut().trim_text(true);
    let mut paragraphs = xml_text(&mut reader, "t")?;
    paragraphs.truncate(2000);
    let text = paragraphs.join("\n\n");
    Ok(json!({
        "kind": "document",
        "paragraphs": paragraphs,
        "text": text,
        "size": xml.len(),
    }))
}

fn decode_preview_text(bytes: &[u8]) -> Option<String> {
    let nul_count = bytes.iter().filter(|byte| **byte == 0).count();
    if !bytes.is_empty() && nul_count * 20 > bytes.len() {
        return None;
    }
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8(bytes[3..].to_vec()).ok();
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (text, _, _) = encoding_rs::UTF_16LE.decode(&bytes[2..]);
        return Some(text.into_owned());
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (text, _, _) = encoding_rs::UTF_16BE.decode(&bytes[2..]);
        return Some(text.into_owned());
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return Some(text.to_string());
    }
    let (text, _, had_errors) = encoding_rs::GB18030.decode(bytes);
    (!had_errors).then(|| text.into_owned())
}

fn parse_csv_preview(text: &str) -> Value {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if quoted {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    quoted = false;
                }
            } else {
                field.push(ch);
            }
            continue;
        }
        match ch {
            '"' if field.is_empty() => quoted = true,
            ',' => {
                row.push(std::mem::take(&mut field));
            }
            '\n' => {
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
                if rows.len() >= 800 {
                    break;
                }
            }
            '\r' => {}
            _ => field.push(ch),
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    let total_rows = rows.len();
    let max_cols = rows.iter().map(Vec::len).max().unwrap_or(0);
    let rows = rows
        .into_iter()
        .map(|row| row.into_iter().take(60).collect::<Vec<_>>())
        .collect::<Vec<_>>();
    json!({
        "kind": "sheet",
        "sheets": [{
            "name": "CSV",
            "rows": rows,
            "rowCount": total_rows,
            "colCount": max_cols,
            "truncated": total_rows >= 800 || max_cols > 60,
        }],
        "sheetCount": 1,
        "truncatedSheets": false,
    })
}

fn file_is_zip(path: &PathBuf) -> bool {
    let mut head = [0u8; 4];
    File::open(path)
        .and_then(|mut file| file.read_exact(&mut head))
        .map(|_| head == *b"PK\x03\x04" || head == *b"PK\x05\x06")
        .unwrap_or(false)
}

fn office_family(ext: &str) -> Option<(&'static str, &'static str, &'static str)> {
    match ext {
        "docx" | "docm" => Some(("word", "", "")),
        "doc" => Some(("word", "", "")),
        "odt" | "ott" | "rtf" => Some(("word", "", "")),
        "wps" => Some(("word", "docx", "doc")),
        "wpt" => Some(("word", "docx", "doc")),
        "pptx" | "pptm" => Some(("powerpoint", "", "")),
        "ppt" => Some(("powerpoint", "", "")),
        "dps" => Some(("powerpoint", "pptx", "ppt")),
        "dpt" => Some(("powerpoint", "pptx", "ppt")),
        "xlsx" | "xlsm" => Some(("excel", "", "")),
        "xls" => Some(("excel", "", "")),
        "et" => Some(("excel", "xlsx", "xls")),
        "ett" => Some(("excel", "xlsx", "xls")),
        _ => None,
    }
}

fn ps_quote(path: &PathBuf) -> String {
    format!("'{}'", path.to_string_lossy().replace('\'', "''"))
}

fn office_preview_pdf(path: &PathBuf, ext: &str) -> Result<PathBuf, String> {
    let (family, zip_ext, binary_ext) = office_family(ext).ok_or_else(|| "不是 Office/WPS 文件".to_string())?;
    let meta = fs::metadata(path).map_err(|e| format!("无法读取 Office 文件：{e}"))?;
    if !meta.is_file() {
        return Err("不是文件".to_string());
    }
    if meta.len() > 256 * 1024 * 1024 {
        return Err("Office 文件超过 256 MB 转换上限".to_string());
    }

    let cache_dir = std::env::temp_dir().join("pi-agent-office-preview");
    fs::create_dir_all(&cache_dir).map_err(|e| format!("无法创建 Office 缓存目录：{e}"))?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let mut hasher = DefaultHasher::new();
    path.to_string_lossy().hash(&mut hasher);
    meta.len().hash(&mut hasher);
    modified.hash(&mut hasher);
    let pdf = cache_dir.join(format!("{:016x}.pdf", hasher.finish()));
    if pdf.is_file() && fs::metadata(&pdf).map(|m| m.len() > 0).unwrap_or(false) {
        return Ok(pdf);
    }

    let temp_source = if !zip_ext.is_empty() && matches!(ext, "wps" | "wpt" | "dps" | "dpt" | "et" | "ett") {
        let target_ext = if file_is_zip(path) { zip_ext } else { binary_ext };
        let temp = std::env::temp_dir().join(format!(
            "pi-agent-office-{}-{}.{}",
            std::process::id(),
            new_preview_token(),
            target_ext
        ));
        fs::copy(path, &temp).map_err(|e| format!("无法准备 WPS 转换副本：{e}"))?;
        Some(temp)
    } else {
        None
    };
    let source = temp_source.as_ref().unwrap_or(path);
    let source_q = ps_quote(source);
    let output_q = ps_quote(&pdf);

    let script = match family {
        "word" => format!(
            "$ErrorActionPreference='Stop'; $app=New-Object -ComObject Word.Application; $app.Visible=$false; $app.DisplayAlerts=0; $app.AutomationSecurity=3; try {{ $doc=$app.Documents.Open({source_q},$false,$true); $doc.ExportAsFixedFormat({output_q},17); $doc.Close($false) }} finally {{ $app.Quit() }}"
        ),
        "powerpoint" => format!(
            "$ErrorActionPreference='Stop'; $app=New-Object -ComObject PowerPoint.Application; $app.DisplayAlerts=1; $app.AutomationSecurity=3; try {{ $pres=$app.Presentations.Open({source_q},$true,$false,$false); $pres.SaveAs({output_q},32); $pres.Close() }} finally {{ $app.Quit() }}"
        ),
        "excel" => format!(
            "$ErrorActionPreference='Stop'; $app=New-Object -ComObject Excel.Application; $app.Visible=$false; $app.DisplayAlerts=$false; $app.AutomationSecurity=3; try {{ $wb=$app.Workbooks.Open({source_q},0,$true); $wb.ExportAsFixedFormat(0,{output_q}); $wb.Close($false) }} finally {{ $app.Quit() }}"
        ),
        _ => return Err("不支持的 Office 类型".to_string()),
    };

    let mut child = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &script])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("无法启动 Office 转换：{e}"))?;
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if started.elapsed() > Duration::from_secs(15) {
                    #[cfg(windows)]
                    {
                        let pid = child.id().to_string();
                        let _ = Command::new("taskkill")
                            .args(["/PID", &pid, "/T", "/F"])
                            .stdout(Stdio::null())
                            .stderr(Stdio::null())
                            .status();
                    }
                    let _ = child.kill();
                    let _ = child.wait();
                    if let Some(temp) = &temp_source {
                        let _ = fs::remove_file(temp);
                    }
                    return Err("Office 转换超时".to_string());
                }
                thread::sleep(Duration::from_millis(100));
            }
            Err(_) => break,
        }
    }
    if let Some(temp) = &temp_source {
        let _ = fs::remove_file(temp);
    }
    if pdf.is_file() && fs::metadata(&pdf).map(|m| m.len() > 0).unwrap_or(false) {
        Ok(pdf)
    } else {
        Err("Office 未能生成 PDF（可能未安装对应应用，或文件格式不受支持）".to_string())
    }
}

#[tauri::command]
fn preview_file(path: String, max_bytes: Option<usize>) -> Result<Value, String> {
    let file = PathBuf::from(&path);
    let meta = fs::metadata(&file).map_err(|e| format!("无法读取文件：{e}"))?;
    let ext = file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(
        ext.as_str(),
        "zip" | "rar" | "7z" | "tar" | "gz" | "tgz" | "bz2" | "xz" | "iso"
    ) {
        let root = extract_archive(&file)?;
        return Ok(json!({
            "kind": "archive",
            "root": root.to_string_lossy(),
            "name": file.file_name().and_then(|n| n.to_str()).unwrap_or("archive"),
            "size": meta.len(),
        }));
    }
    // TIFF is not decoded by the WebView natively; the renderer uses UTIF
    // in the webview and streams the original bytes through the local server.
    if matches!(ext.as_str(), "tif" | "tiff") {
        let url = preview_file_url(&file)?;
        return Ok(json!({
            "kind": "tiff",
            "mime": "image/tiff",
            "url": url,
            "size": meta.len(),
        }));
    }
    // PDFs are streamed through the local range server instead of being
    // base64-encoded, so large documents do not hit the preview byte cap.
    if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "ico" | "avif") {
        let url = preview_file_url(&file)?;
        let mime = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            "bmp" => "image/bmp",
            "ico" => "image/x-icon",
            "avif" => "image/avif",
            _ => "application/octet-stream",
        };
        return Ok(json!({ "kind": "url", "mime": mime, "url": url, "size": meta.len() }));
    }
    // Modern OOXML files are read directly. Office COM automation can hang
    // behind Protected View or a stale Word/PowerPoint dialog, so it must not
    // block a lightweight text preview for formats we can parse locally.
    if matches!(ext.as_str(), "docx" | "docm") {
        if meta.len() > 128 * 1024 * 1024 {
            return Err("DOCX 超过 128 MB 预览上限".to_string());
        }
        return preview_docx(&file);
    }
    if matches!(ext.as_str(), "pptx" | "pptm") {
        if meta.len() > 128 * 1024 * 1024 {
            return Err("PPTX 超过 128 MB 预览上限".to_string());
        }
        return preview_pptx(&file);
    }
    if matches!(ext.as_str(), "odt" | "ott") {
        return preview_odt(&file);
    }
    if matches!(ext.as_str(), "doc" | "ppt" | "rtf" | "wps" | "wpt" | "dps" | "dpt" | "et" | "ett") {
        if let Ok(pdf) = office_preview_pdf(&file, &ext) {
            let url = preview_file_url(&pdf)?;
            return Ok(json!({
                "kind": "url",
                "mime": "application/pdf",
                "url": url,
                "size": fs::metadata(&pdf).map(|meta| meta.len()).unwrap_or(0),
            }));
        }
        if matches!(ext.as_str(), "doc" | "ppt" | "wps" | "wpt" | "dps" | "dpt" | "et" | "ett") {
            return Ok(json!({
                "kind": "unsupported",
                "mime": "application/octet-stream",
                "size": meta.len(),
                "message": "WPS/旧版 Office 二进制格式需要本机 WPS、LibreOffice 或 Microsoft Office 转换为 PDF 后才能预览；也可以另存为 docx/pptx/xlsx。",
            }));
        }
    }
    if ext == "pdf" {
        let url = preview_file_url(&file)?;
        return Ok(json!({
            "kind": "url",
            "mime": "application/pdf",
            "url": url,
            "size": meta.len(),
        }));
    }
    if matches!(ext.as_str(), "epub" | "djvu" | "djv") {
        if meta.len() > 256 * 1024 * 1024 {
            return Err("EPUB/DjVu 超过 256 MB 预览上限".to_string());
        }
        let url = preview_file_url(&file)?;
        return Ok(json!({
            "kind": if ext == "epub" { "epub" } else { "djvu" },
            "mime": if ext == "epub" { "application/epub+zip" } else { "image/vnd.djvu" },
            "url": url,
            "size": meta.len(),
        }));
    }
    if matches!(ext.as_str(), "xlsx" | "xlsm" | "xls" | "ods") {
        if meta.len() > 128 * 1024 * 1024 {
            return Err("表格文件超过 128 MB 预览上限".to_string());
        }
        return preview_sheet_workbook(&file);
    }
    if ext == "csv" {
        if meta.len() > 32 * 1024 * 1024 {
            return Err("CSV 超过 32 MB 预览上限".to_string());
        }
        let text = fs::read_to_string(&file).map_err(|e| format!("无法读取 CSV：{e}"))?;
        return Ok(parse_csv_preview(&text));
    }
    if matches!(ext.as_str(), "drawio" | "dio") || path.ends_with(".drawio.xml") {
        if meta.len() > 32 * 1024 * 1024 {
            return Err("draw.io 文件超过 32 MB 预览上限".to_string());
        }
        let bytes = fs::read(&file).map_err(|e| format!("无法读取 draw.io 文件：{e}"))?;
        let text = decode_preview_text(&bytes).ok_or_else(|| "无法读取 draw.io XML 文本".to_string())?;
        return Ok(json!({
            "kind": "drawio",
            "text": text,
            "size": text.len(),
        }));
    }
    let limit = max_bytes.unwrap_or(8 * 1024 * 1024);
    if meta.len() as usize > limit {
        return Err(format!("文件超过预览上限（{} MB）", limit / 1024 / 1024));
    }
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "html" | "htm" => "text/html",
        _ => "",
    };
    let bytes = fs::read(&file).map_err(|e| e.to_string())?;
    if !mime.is_empty() {
        return Ok(json!({
            "kind": "data",
            "mime": mime,
            "data": base64_encode(&bytes),
            "size": bytes.len(),
        }));
    }
    let text = match decode_preview_text(&bytes) {
        Some(text) => text,
        None => {
            return Ok(json!({
                "kind": "unsupported",
                "mime": "application/octet-stream",
                "size": bytes.len(),
                "message": "该格式暂不支持内置预览",
            }));
        }
    };
    Ok(json!({
        "kind": if ext == "md" || ext == "markdown" { "markdown" } else { "text" },
        "text": text,
        "size": text.len(),
    }))
}

#[tauri::command]
fn read_text_file(path: String, max_bytes: Option<usize>) -> Result<String, String> {
    let limit = max_bytes.unwrap_or(512 * 1024);
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() as usize > limit {
        return Err(format!("文件过大（{} 字节，上限 {} 字节）", meta.len(), limit));
    }
    fs::read_to_string(&path).map_err(|e| format!("无法以文本读取：{e}"))
}

fn pty_stop_inner(state: &PtyState) {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
        }
    }
    if let Ok(mut guard) = state.writer.lock() {
        let _ = guard.take();
    }
    if let Ok(mut guard) = state.master.lock() {
        let _ = guard.take();
    }
}

#[tauri::command]
fn pty_start(
    app: AppHandle,
    state: State<'_, PtyState>,
    workspace: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
) -> Result<Value, String> {
    pty_stop_inner(&state);
    let pty_system = portable_pty::native_pty_system();
    let pair = pty_system
        .openpty(portable_pty::PtySize {
            rows: rows.unwrap_or(24).max(4),
            cols: cols.unwrap_or(90).max(20),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("无法创建终端：{e}"))?;

    let mut builder = portable_pty::CommandBuilder::new("powershell.exe");
    builder.args(["-NoLogo"]);
    builder.env("TERM", "xterm-256color");
    if let Some(ws) = workspace.filter(|w| !w.trim().is_empty()) {
        builder.cwd(ws);
    }
    let child = pair
        .slave
        .spawn_command(builder)
        .map_err(|e| format!("无法启动 PowerShell：{e}"))?;
    let pid = child.process_id();
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("无法读取终端：{e}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("无法写入终端：{e}"))?;

    if let Ok(mut guard) = state.writer.lock() {
        *guard = Some(writer);
    }
    if let Ok(mut guard) = state.child.lock() {
        *guard = Some(child);
    }
    if let Ok(mut guard) = state.master.lock() {
        *guard = Some(pair.master);
    }

    let app_handle = app.clone();
    thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let text = String::from_utf8_lossy(&buf[..n]).to_string();
                    let _ = app_handle.emit("pty-output", text);
                }
                Err(_) => break,
            }
        }
        let _ = app_handle.emit("pty-exit", ());
    });
    Ok(json!({ "pid": pid, "shell": "powershell.exe" }))
}

#[tauri::command]
fn pty_write(state: State<'_, PtyState>, data: String) -> Result<(), String> {
    let mut guard = state.writer.lock().map_err(|e| e.to_string())?;
    let writer = guard.as_mut().ok_or_else(|| "终端未启动".to_string())?;
    writer
        .write_all(data.as_bytes())
        .map_err(|e| format!("写入终端失败：{e}"))?;
    writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
fn pty_resize(state: State<'_, PtyState>, cols: u16, rows: u16) -> Result<(), String> {
    let guard = state.master.lock().map_err(|e| e.to_string())?;
    let master = guard.as_ref().ok_or_else(|| "终端未启动".to_string())?;
    master
        .resize(portable_pty::PtySize {
            rows: rows.max(4),
            cols: cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("调整终端大小失败：{e}"))
}

#[tauri::command]
fn pty_stop(state: State<'_, PtyState>) -> Result<(), String> {
    pty_stop_inner(&state);
    Ok(())
}

fn checkpoint_root(app: &AppHandle) -> PathBuf {
    app_data(app).join("checkpoints")
}

fn walk_workspace_files(root: &PathBuf, dir: &PathBuf, out: &mut Vec<PathBuf>, limit: usize) {
    if out.len() >= limit {
        return;
    }
    let Ok(reader) = fs::read_dir(dir) else {
        return;
    };
    for entry in reader.flatten() {
        if out.len() >= limit {
            break;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            if !is_skipped_dir(&name) {
                walk_workspace_files(root, &path, out, limit);
            }
        } else if meta.is_file() && meta.len() <= 8 * 1024 * 1024 {
            out.push(path);
        }
    }
}

fn read_text_limited(path: &PathBuf, max: usize) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() as usize > max {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    String::from_utf8(bytes).ok()
}

#[tauri::command]
fn snapshot_workspace(app: AppHandle, root: String, label: Option<String>) -> Result<Value, String> {
    let root_path = PathBuf::from(&root);
    if !root_path.is_dir() {
        return Err(format!("不是目录：{root}"));
    }
    let created = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let id = format!("cp-{created}");
    let dest = checkpoint_root(&app).join(&id);
    let files_dir = dest.join("files");
    fs::create_dir_all(&files_dir).map_err(|e| e.to_string())?;
    let mut files = Vec::new();
    walk_workspace_files(&root_path, &root_path, &mut files, 1500);
    let mut entries = Vec::new();
    for src in files {
        let Ok(rel) = src.strip_prefix(&root_path) else {
            continue;
        };
        let target = files_dir.join(rel);
        if let Some(parent) = target.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::copy(&src, &target).is_ok() {
            entries.push(json!({
                "path": rel.to_string_lossy().replace('\\', "/"),
                "size": fs::metadata(&target).map(|m| m.len()).unwrap_or(0),
            }));
        }
    }
    let meta = json!({
        "id": id,
        "label": label.unwrap_or_else(|| "检查点".to_string()),
        "root": root,
        "created": created,
        "files": entries,
    });
    fs::write(dest.join("meta.json"), serde_json::to_string_pretty(&meta).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(meta)
}

#[tauri::command]
fn list_checkpoints(app: AppHandle) -> Result<Vec<Value>, String> {
    let dir = checkpoint_root(&app);
    let Ok(reader) = fs::read_dir(dir) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for entry in reader.flatten() {
        let meta_path = entry.path().join("meta.json");
        if let Ok(text) = fs::read_to_string(meta_path) {
            if let Ok(value) = serde_json::from_str::<Value>(&text) {
                out.push(value);
            }
        }
    }
    out.sort_by(|a, b| {
        let am = a.get("created").and_then(|v| v.as_u64()).unwrap_or(0);
        let bm = b.get("created").and_then(|v| v.as_u64()).unwrap_or(0);
        bm.cmp(&am)
    });
    Ok(out)
}

fn load_checkpoint(app: &AppHandle, id: &str) -> Result<(PathBuf, Value), String> {
    if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("检查点 ID 无效".to_string());
    }
    let dir = checkpoint_root(app).join(id);
    let text = fs::read_to_string(dir.join("meta.json")).map_err(|e| format!("检查点不存在：{e}"))?;
    let meta: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    Ok((dir, meta))
}

#[tauri::command]
fn diff_checkpoint(app: AppHandle, id: String) -> Result<Value, String> {
    let (dir, meta) = load_checkpoint(&app, &id)?;
    let root = PathBuf::from(meta.get("root").and_then(|v| v.as_str()).unwrap_or(""));
    let entries = meta.get("files").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let mut snapshot_paths = std::collections::HashSet::new();
    let mut files = Vec::new();
    for entry in entries {
        let rel = entry.get("path").and_then(|v| v.as_str()).unwrap_or("");
        if rel.is_empty() {
            continue;
        }
        snapshot_paths.insert(rel.to_string());
        let snap = dir.join("files").join(rel);
        let current = root.join(rel);
        let old = read_text_limited(&snap, 320 * 1024);
        let new = read_text_limited(&current, 320 * 1024);
        let old_bytes = fs::read(&snap).ok();
        let new_bytes = fs::read(&current).ok();
        if new_bytes.is_none() {
            files.push(json!({ "path": rel, "status": "deleted", "old": old, "new": null }));
        } else if old_bytes != new_bytes {
            files.push(json!({
                "path": rel,
                "status": "modified",
                "old": old,
                "new": new,
                "binary": old.is_none() || new.is_none(),
            }));
        }
    }
    let mut current_files = Vec::new();
    walk_workspace_files(&root, &root, &mut current_files, 1500);
    for path in current_files {
        let Ok(rel) = path.strip_prefix(&root) else {
            continue;
        };
        let rel = rel.to_string_lossy().replace('\\', "/");
        if !snapshot_paths.contains(&rel) {
            files.push(json!({
                "path": rel,
                "status": "added",
                "old": null,
                "new": read_text_limited(&path, 320 * 1024),
            }));
        }
    }
    Ok(json!({ "id": id, "meta": meta, "files": files }))
}

#[tauri::command]
fn restore_checkpoint(app: AppHandle, id: String) -> Result<Value, String> {
    let (dir, meta) = load_checkpoint(&app, &id)?;
    let root = PathBuf::from(meta.get("root").and_then(|v| v.as_str()).unwrap_or(""));
    if !root.is_dir() {
        return Err(format!("工作区不存在：{}", root.to_string_lossy()));
    }
    let entries = meta.get("files").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let mut restored = 0;
    for entry in entries {
        let rel = entry.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let snap = dir.join("files").join(rel);
        let target = root.join(rel);
        if let Some(parent) = target.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::copy(&snap, &target).is_ok() {
            restored += 1;
        }
    }
    Ok(json!({ "restored": restored }))
}

#[tauri::command]
fn delete_checkpoint(app: AppHandle, id: String) -> Result<(), String> {
    let (dir, _) = load_checkpoint(&app, &id)?;
    fs::remove_dir_all(dir).map_err(|e| e.to_string())
}

#[tauri::command]
fn pi_packages(query: Option<String>) -> Result<Vec<Value>, String> {
    fn decode(value: &str) -> String {
        value
            .replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
    }
    fn attr(block: &str, key: &str) -> String {
        let needle = format!("{key}=\"");
        block
            .find(&needle)
            .and_then(|start| {
                let rest = &block[start + needle.len()..];
                rest.find('"').map(|end| rest[..end].to_string())
            })
            .unwrap_or_default()
    }
    let mut cmd = Command::new("curl");
    cmd.args(["-sS", "-L", "--max-time", "25", "https://pi.dev/packages"]);
    if let Some(query) = query.as_deref().map(str::trim).filter(|q| !q.is_empty()) {
        cmd.args(["--get", "--data-urlencode", &format!("name={query}")]);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let output = cmd.output().map_err(|e| format!("读取 pi.dev 包目录失败：{e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }
    let html = String::from_utf8_lossy(&output.stdout);
    let mut packages = Vec::new();
    for block in html.split("data-package-card=\"true\"").skip(1) {
        let name = attr(block, "data-package-name");
        if name.is_empty() {
            continue;
        }
        let description = block
            .split("<p class=\"packages-desc\">")
            .nth(1)
            .and_then(|part| part.split("</p>").next())
            .map(decode)
            .unwrap_or_default();
        let author = block
            .split("<div class=\"packages-meta\">")
            .nth(1)
            .and_then(|part| part.split("</div>").next())
            .and_then(|part| part.split("<span>").nth(1))
            .and_then(|part| part.split("</span>").next())
            .map(decode)
            .unwrap_or_default();
        let downloads = attr(block, "data-package-downloads");
        let package_type = attr(block, "data-package-types");
        let path = attr(block, "data-package-path");
        packages.push(json!({
            "name": name,
            "description": description,
            "author": author,
            "downloads": downloads.parse::<u64>().unwrap_or(0),
            "types": package_type,
            "path": path,
        }));
        if packages.len() >= 60 {
            break;
        }
    }
    Ok(packages)
}

#[tauri::command]
fn npm_search(query: String, size: Option<usize>) -> Result<Vec<Value>, String> {
    fn encode(s: &str) -> String {
        let mut out = String::new();
        for b in s.bytes() {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
                out.push(b as char);
            } else {
                out.push_str(&format!("%{:02X}", b));
            }
        }
        out
    }
    let count = size.unwrap_or(12).min(30);
    let url = format!(
        "https://registry.npmjs.org/-/v1/search?text={}&size={}",
        encode(&query),
        count
    );
    let mut cmd = Command::new("curl");
    cmd.args(["-sS", "-L", "--max-time", "20", &url]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd.output().map_err(|e| format!("运行 curl 失败：{e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).to_string());
    }
    let data: Value = serde_json::from_slice(&out.stdout).map_err(|e| format!("解析市场响应失败：{e}"))?;
    let mut result = Vec::new();
    if let Some(objects) = data.get("objects").and_then(|v| v.as_array()) {
        for object in objects {
            if let Some(pkg) = object.get("package") {
                result.push(json!({
                    "name": pkg.get("name").and_then(|v| v.as_str()).unwrap_or(""),
                    "version": pkg.get("version").and_then(|v| v.as_str()).unwrap_or(""),
                    "description": pkg.get("description").and_then(|v| v.as_str()).unwrap_or(""),
                    "author": pkg.get("publisher").and_then(|v| v.get("username")).and_then(|v| v.as_str()).unwrap_or(""),
                    "link": pkg.get("links").and_then(|v| v.get("npm")).and_then(|v| v.as_str()).unwrap_or(""),
                }));
            }
        }
    }
    Ok(result)
}

#[tauri::command]
fn frame_policy(url: String) -> Value {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return json!({ "allowed": true, "reason": "" });
    }
    let mut cmd = Command::new("curl");
    cmd.args([
        "-sS",
        "-L",
        "--max-time",
        "10",
        "-A",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "-D",
        "-",
        "-o",
        "NUL",
        &url,
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let output = match cmd.output() {
        Ok(output) => output,
        Err(_) => return json!({ "allowed": true, "reason": "" }),
    };
    let headers = String::from_utf8_lossy(&output.stdout).to_lowercase();
    let x_frame = headers
        .lines()
        .filter_map(|line| line.strip_prefix("x-frame-options:"))
        .map(str::trim)
        .last()
        .unwrap_or("");
    let csp = headers
        .lines()
        .filter_map(|line| line.strip_prefix("content-security-policy:"))
        .map(str::trim)
        .last()
        .unwrap_or("");
    let blocked_by_xfo = x_frame.contains("deny") || x_frame.contains("sameorigin");
    let blocked_by_csp = csp.contains("frame-ancestors");
    if blocked_by_xfo || blocked_by_csp {
        let reason = if blocked_by_xfo {
            "该网站设置了 X-Frame-Options，禁止被其他页面嵌入。"
        } else {
            "该网站设置了 CSP frame-ancestors，禁止被其他页面嵌入。"
        };
        json!({ "allowed": false, "reason": reason })
    } else {
        json!({ "allowed": true, "reason": "" })
    }
}

fn native_bounds(x: f64, y: f64, width: f64, height: f64) -> (f64, f64, f64, f64) {
    (
        x.max(0.0),
        y.max(0.0),
        width.max(40.0),
        height.max(60.0),
    )
}

fn native_label() -> String {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    format!("pi-browser-native-{stamp}")
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct AdblockConfig {
    #[serde(default)]
    manual: String,
    #[serde(default)]
    lists: Vec<String>,
    #[serde(default)]
    updated_at: u64,
}

#[derive(Default)]
struct AdblockRules {
    block_hosts: HashSet<String>,
    allow_hosts: HashSet<String>,
    block_paths: Vec<(String, String)>,
    allow_paths: Vec<(String, String)>,
}

fn adblock_clean_host(value: &str) -> Option<String> {
    let mut host = value
        .trim()
        .trim_matches('|')
        .trim_matches('^')
        .trim_end_matches('.')
        .to_lowercase();
    while host.starts_with("*.") {
        host = host[2..].to_string();
    }
    if host.is_empty()
        || host.contains('/')
        || host.contains('*')
        || host.contains('?')
        || host.contains('=')
        || host.contains('$')
        || host.contains("##")
        || host.contains("#@#")
        || host.parse::<IpAddr>().is_ok()
    {
        return None;
    }
    if !host.contains('.') && host != "localhost" {
        return None;
    }
    if host == "localhost" || host.ends_with(".localhost") {
        return None;
    }
    if !host
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.' || c == '_')
    {
        return None;
    }
    Some(host)
}

fn adblock_clean_path(path: &str) -> Option<String> {
    let path = path.trim().trim_end_matches('^');
    if path.is_empty() {
        return None;
    }
    if path.contains('*') || path.contains('$') {
        return None;
    }
    if path.starts_with('/') {
        Some(path.to_string())
    } else {
        Some(format!("/{path}"))
    }
}

fn adblock_add_rule(rules: &mut AdblockRules, host: &str, path: Option<String>, allow: bool) {
    let Some(host) = adblock_clean_host(host) else {
        return;
    };
    if allow {
        if let Some(path) = path.and_then(|path| adblock_clean_path(&path)) {
            rules.allow_paths.push((host, path));
        } else {
            rules.allow_hosts.insert(host);
        }
    } else if let Some(path) = path.and_then(|path| adblock_clean_path(&path)) {
        rules.block_paths.push((host, path));
    } else {
        rules.block_hosts.insert(host);
    }
}

fn adblock_add_line(rules: &mut AdblockRules, raw: &str) {
    let line = raw.trim();
    if line.is_empty()
        || line.starts_with('!')
        || line.starts_with('[')
        || line.starts_with('#')
        || line.contains("##")
        || line.contains("#@#")
        || line.contains("#?#")
    {
        return;
    }

    // AdGuard DNS / dnsmasq: address=/example.com/0.0.0.0
    if let Some(rest) = line.strip_prefix("address=/") {
        if let Some(host) = rest.split('/').next() {
            adblock_add_rule(rules, host, None, false);
        }
        return;
    }

    // Hosts-file lines: 0.0.0.0 ads.example.com
    let fields: Vec<&str> = line.split_whitespace().collect();
    if fields.len() >= 2 && fields[0].parse::<IpAddr>().is_ok() {
        for field in fields.iter().skip(1) {
            if field.starts_with('#') {
                break;
            }
            adblock_add_rule(rules, field, None, false);
        }
        return;
    }

    let (allow, body) = if let Some(rest) = line.strip_prefix("@@") {
        (true, rest)
    } else {
        (false, line)
    };
    let body = body.split('$').next().unwrap_or(body).trim();
    let body = body.split_whitespace().next().unwrap_or(body);
    if body.is_empty() || (body.starts_with('/') && body.ends_with('/')) {
        // Regular-expression filters are intentionally ignored: they are not
        // safe to translate into a host filter without a regex engine.
        return;
    }

    let body = body.strip_prefix("||").unwrap_or(body);
    let body = body.trim_start_matches('|');
    if body.starts_with("http://") || body.starts_with("https://") {
        if let Ok(parsed) = Url::parse(body) {
            if let Some(host) = parsed.host_str() {
                let path = parsed.path();
                adblock_add_rule(
                    rules,
                    host,
                    if path == "/" { None } else { Some(path.to_string()) },
                    allow,
                );
            }
        }
        return;
    }

    if let Some((host, path)) = body.split_once('/') {
        adblock_add_rule(rules, host, Some(path.to_string()), allow);
    } else {
        adblock_add_rule(rules, body, None, allow);
    }
}

impl AdblockRules {
    fn add_text(&mut self, text: &str) -> usize {
        let mut lines = 0;
        for line in text.lines() {
            adblock_add_line(self, line);
            lines += 1;
        }
        lines
    }

    fn block_count(&self) -> usize {
        self.block_hosts.len() + self.block_paths.len()
    }

    fn allow_count(&self) -> usize {
        self.allow_hosts.len() + self.allow_paths.len()
    }

    fn host_matches(set: &HashSet<String>, host: &str) -> bool {
        let host = host.trim_end_matches('.').to_lowercase();
        let mut current = host.as_str();
        loop {
            if set.contains(current) {
                return true;
            }
            match current.find('.') {
                Some(index) => current = &current[index + 1..],
                None => return false,
            }
        }
    }

    fn path_matches(paths: &[(String, String)], host: &str, path: &str) -> bool {
        paths.iter().any(|(rule_host, rule_path)| {
            Self::host_suffix(host, rule_host) && path.starts_with(rule_path)
        })
    }

    fn host_suffix(host: &str, suffix: &str) -> bool {
        let host = host.trim_end_matches('.').to_lowercase();
        let suffix = suffix.trim_end_matches('.').to_lowercase();
        host == suffix || host.ends_with(&format!(".{suffix}"))
    }

    fn should_block(&self, uri: &str) -> bool {
        let Ok(parsed) = Url::parse(uri) else {
            return false;
        };
        let Some(host) = parsed.host_str() else {
            return false;
        };
        let path = parsed.path();
        if Self::host_matches(&self.allow_hosts, host)
            || Self::path_matches(&self.allow_paths, host, path)
        {
            return false;
        }
        Self::host_matches(&self.block_hosts, host)
            || Self::path_matches(&self.block_paths, host, path)
    }
}

fn adblock_dir(app: &AppHandle) -> PathBuf {
    app_data(app).join("adblock")
}

fn adblock_config_path(app: &AppHandle) -> PathBuf {
    adblock_dir(app).join("config.json")
}

fn adblock_cache_path(app: &AppHandle, url: &str) -> PathBuf {
    let mut hasher = DefaultHasher::new();
    url.hash(&mut hasher);
    adblock_dir(app).join(format!("cache-{:016x}.txt", hasher.finish()))
}

fn load_adblock_config(app: &AppHandle) -> AdblockConfig {
    fs::read_to_string(adblock_config_path(app))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save_adblock_config(app: &AppHandle, config: &AdblockConfig) -> Result<(), String> {
    let dir = adblock_dir(app);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(
        adblock_config_path(app),
        serde_json::to_string_pretty(config).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}

fn adblock_base_hosts() -> &'static [&'static str] {
    &[
        "doubleclick.net", "googlesyndication.com", "googleadservices.com",
        "google-analytics.com", "googletagmanager.com", "adservice.google.com",
        "amazon-adsystem.com", "scorecardresearch.com", "adnxs.com", "criteo.com",
        "criteo.net", "taboola.com", "outbrain.com", "moatads.com", "pubmatic.com",
        "rubiconproject.com", "openx.net", "casalemedia.com", "33across.com",
        "adsrvr.org", "bidswitch.net", "sharethrough.com", "smartadserver.com",
        "advertising.com", "media.net", "zedo.com", "exelator.com", "bluekai.com",
        "krxd.net", "demdex.net", "quantserve.com", "mathtag.com", "sitescout.com",
        "turn.com", "agkn.com", "rlcdn.com", "adform.net", "3lift.com", "teads.tv",
        "spotxchange.com", "innovid.com", "serving-sys.com", "flashtalking.com",
    ]
}

fn build_adblock_rules(app: &AppHandle) -> AdblockRules {
    let config = load_adblock_config(app);
    let mut rules = AdblockRules::default();
    for host in adblock_base_hosts() {
        rules.block_hosts.insert((*host).to_string());
    }
    rules.add_text(&config.manual);
    // Backwards compatibility with the original single-file domain list.
    if let Ok(legacy) = fs::read_to_string(app_data(app).join("adblock.txt")) {
        rules.add_text(&legacy);
    }
    for url in &config.lists {
        if let Ok(text) = fs::read_to_string(adblock_cache_path(app, url)) {
            rules.add_text(&text);
        }
    }
    rules
}

fn adblock_rules_store() -> &'static RwLock<AdblockRules> {
    static RULES: OnceLock<RwLock<AdblockRules>> = OnceLock::new();
    RULES.get_or_init(|| RwLock::new(AdblockRules::default()))
}

fn reload_adblock_rules(app: &AppHandle) {
    let rules = build_adblock_rules(app);
    if let Ok(mut guard) = adblock_rules_store().write() {
        *guard = rules;
    }
}

fn adblock_should_block(uri: &str) -> bool {
    adblock_rules_store()
        .read()
        .map(|rules| rules.should_block(uri))
        .unwrap_or(false)
}

fn adblock_state_value(app: &AppHandle) -> Value {
    let config = load_adblock_config(app);
    let (block_count, allow_count) = adblock_rules_store()
        .read()
        .map(|rules| (rules.block_count(), rules.allow_count()))
        .unwrap_or((0, 0));
    let cached = config
        .lists
        .iter()
        .filter(|url| adblock_cache_path(app, url).is_file())
        .count();
    json!({
        "manual": config.manual,
        "lists": config.lists,
        "updatedAt": config.updated_at,
        "blockCount": block_count,
        "allowCount": allow_count,
        "cachedLists": cached,
        "legacyFile": app_data(app).join("adblock.txt").to_string_lossy(),
        "cacheDir": adblock_dir(app).join("cache-*.txt").to_string_lossy(),
    })
}

#[tauri::command]
fn adblock_state(app: AppHandle) -> Value {
    reload_adblock_rules(&app);
    adblock_state_value(&app)
}

#[tauri::command]
fn save_adblock_settings(
    app: AppHandle,
    manual: String,
    lists: Vec<String>,
) -> Result<Value, String> {
    let mut normalized = Vec::new();
    for url in lists {
        let url = url.trim().to_string();
        if url.is_empty() || normalized.contains(&url) {
            continue;
        }
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            return Err(format!("规则列表必须是 http/https URL：{url}"));
        }
        normalized.push(url);
    }
    let config = AdblockConfig {
        manual,
        lists: normalized,
        updated_at: load_adblock_config(&app).updated_at,
    };
    save_adblock_config(&app, &config)?;
    reload_adblock_rules(&app);
    Ok(adblock_state_value(&app))
}

fn fetch_adblock_list(url: &str) -> Result<String, String> {
    let mut cmd = Command::new("curl");
    cmd.args([
        "-sS",
        "-L",
        "--compressed",
        "--max-time",
        "45",
        "-A",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36",
        url,
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let output = cmd.output().map_err(|e| format!("curl 启动失败：{e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let text = String::from_utf8_lossy(&output.stdout).to_string();
    if text.trim().is_empty() {
        return Err("列表内容为空".to_string());
    }
    Ok(text)
}

#[tauri::command]
async fn adblock_refresh(app: AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || adblock_refresh_blocking(app))
        .await
        .map_err(|e| format!("更新在线规则失败：{e}"))?
}

fn adblock_refresh_blocking(app: AppHandle) -> Result<Value, String> {
    let mut config = load_adblock_config(&app);
    let dir = adblock_dir(&app);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut results = Vec::new();
    let mut succeeded = 0usize;
    for url in config.lists.clone() {
        match fetch_adblock_list(&url) {
            Ok(text) => {
                if let Err(err) = fs::write(adblock_cache_path(&app, &url), &text) {
                    results.push(json!({ "url": url, "ok": false, "error": err.to_string() }));
                } else {
                    succeeded += 1;
                    results.push(json!({
                        "url": url,
                        "ok": true,
                        "bytes": text.len(),
                    }));
                }
            }
            Err(error) => results.push(json!({ "url": url, "ok": false, "error": error })),
        }
    }
    if succeeded > 0 || config.lists.is_empty() {
        config.updated_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_secs())
            .unwrap_or(0);
        save_adblock_config(&app, &config)?;
    }
    reload_adblock_rules(&app);
    Ok(json!({
        "state": adblock_state_value(&app),
        "results": results,
    }))
}

#[cfg(windows)]
fn install_browser_adblock(webview: &tauri::Webview) {
    use webview2_com::WebResourceRequestedEventHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use windows::core::{HSTRING, Interface, PCWSTR};
    let _ = webview.with_webview(move |platform| {
        let Ok(core) = (unsafe { platform.controller().CoreWebView2() }) else { return };
        let Ok(core2) = core.cast::<ICoreWebView2_2>() else { return };
        let Ok(environment) = (unsafe { core2.Environment() }) else { return };
        let handler = WebResourceRequestedEventHandler::create(Box::new(
            move |_sender, args: Option<ICoreWebView2WebResourceRequestedEventArgs>| unsafe {
                let Some(args) = args else { return Ok(()) };
                let Ok(request) = args.Request() else { return Ok(()) };
                let mut raw = windows::core::PWSTR::null();
                if request.Uri(&mut raw).is_err() {
                    return Ok(());
                }
                let uri = raw.to_string().unwrap_or_default();
                windows::Win32::System::Com::CoTaskMemFree(Some(raw.0 as *const _));
                if !adblock_should_block(&uri) {
                    return Ok(());
                }
                if let Ok(response) = environment.CreateWebResourceResponse(
                    None,
                    403,
                    &HSTRING::from("Blocked"),
                    &HSTRING::from(""),
                ) {
                    let _ = args.SetResponse(&response);
                }
                Ok(())
            },
        ));
        let mut token = 0i64;
        unsafe {
            let _ = core.add_WebResourceRequested(&handler, &mut token);
        }
        unsafe {
            let _ = core.AddWebResourceRequestedFilter(
                PCWSTR(HSTRING::from("*").as_ptr()),
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
            );
        }
    });
}

fn close_native_browser(app: &AppHandle, state: &NativeBrowserState) {
    let label = state.label.lock().ok().and_then(|mut guard| guard.take());
    if let Some(label) = label {
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.close();
        }
    }
}

#[cfg(windows)]
fn install_browser_shortcuts(app: AppHandle, webview: &tauri::Webview) {
    let _ = webview.with_webview(move |platform| {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        use webview2_com::AcceleratorKeyPressedEventHandler;
        use windows::Win32::UI::Input::KeyboardAndMouse::{
            GetKeyState, VK_CONTROL, VK_MENU, VK_SHIFT,
        };

        let controller = platform.controller();
        let handler = AcceleratorKeyPressedEventHandler::create(Box::new(
            move |_sender: Option<ICoreWebView2Controller>, args: Option<ICoreWebView2AcceleratorKeyPressedEventArgs>| {
            let Some(args) = args else {
                return Ok(());
            };
            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND(0);
            unsafe {
                args.KeyEventKind(&mut kind)?;
            }
            if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                return Ok(());
            }
            let mut vk = 0u32;
            unsafe {
                args.VirtualKey(&mut vk)?;
            }
            let ctrl = unsafe { GetKeyState(VK_CONTROL.0 as i32) } < 0;
            let alt = unsafe { GetKeyState(VK_MENU.0 as i32) } < 0;
            let shift = unsafe { GetKeyState(VK_SHIFT.0 as i32) } < 0;

            let key = match vk {
                0x54 if ctrl && !alt => "t",
                0x57 if ctrl && !alt => "w",
                0x52 if ctrl && !alt => "r",
                0x4C if ctrl && !alt => "l",
                0x46 if ctrl && !alt => "f",
                0x4A if ctrl && !alt => "j",
                0x4B if ctrl && !alt => "k",
                0x45 if ctrl && !alt => "e",
                0x50 if ctrl && !alt => "p",
                0x47 if ctrl && !alt => "g",
                0x09 if ctrl => "Tab",
                0x21 if ctrl => "PageUp",
                0x22 if ctrl => "PageDown",
                0x31 if ctrl => "1",
                0x32 if ctrl => "2",
                0x33 if ctrl => "3",
                0x34 if ctrl => "4",
                0x35 if ctrl => "5",
                0x36 if ctrl => "6",
                0x37 if ctrl => "7",
                0x38 if ctrl => "8",
                0x39 if ctrl => "9",
                0x30 if ctrl => "0",
                0xBB if ctrl => "+",
                0xBD if ctrl => "-",
                0x74 => "F5",
                0x75 => "F6",
                0x72 => "F3",
                0x25 if alt => "ArrowLeft",
                0x27 if alt => "ArrowRight",
                0x44 if alt => "d",
                _ => "",
            };
            if key.is_empty() {
                return Ok(());
            }
            let _ = app.emit(
                "native-browser-shortcut",
                json!({ "key": key, "ctrl": ctrl, "alt": alt, "shift": shift }),
            );
            unsafe {
                args.SetHandled(true)?;
            }
            Ok(())
        }));
        let mut token = 0i64;
        unsafe {
            let _ = controller.add_AcceleratorKeyPressed(&handler, &mut token);
        }
    });
}

#[tauri::command]
async fn browser_native_open(
    app: AppHandle,
    state: State<'_, NativeBrowserState>,
    url: String,
    ua: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    adblock: Option<bool>,
) -> Result<Value, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("原生浏览器只支持 http/https URL".to_string());
    }
    let parsed = url.parse::<Url>().map_err(|e| format!("无效 URL：{e}"))?;
    let adblock = adblock.unwrap_or(false);
    if adblock {
        reload_adblock_rules(&app);
    }
    let (x, y, width, height) = native_bounds(x, y, width, height);
    let _op = state.op.lock().map_err(|e| e.to_string())?;
    let mut label_guard = state.label.lock().map_err(|e| e.to_string())?;
    let existing_label = label_guard.clone();
    let same_ua = state
        .ua
        .lock()
        .map(|guard| guard.as_str() == ua)
        .unwrap_or(false);
    let same_adblock = state.adblock.lock().map(|value| *value == adblock).unwrap_or(false);

    if let Some(label) = existing_label {
        if same_ua && same_adblock {
            if let Some(webview) = app.get_webview(&label) {
                let hidden = state.hidden.lock().map(|hidden| *hidden).unwrap_or(false);
                if !hidden {
                    webview
                        .set_position(LogicalPosition::new(x, y))
                        .map_err(|e| e.to_string())?;
                    webview
                        .set_size(LogicalSize::new(width, height))
                        .map_err(|e| e.to_string())?;
                }
                let previous = state.url.lock().map(|value| value.clone()).unwrap_or_default();
                let navigated = previous != url;
                if navigated {
                    webview.navigate(parsed).map_err(|e| e.to_string())?;
                }
                if !hidden {
                    webview.show().map_err(|e| e.to_string())?;
                }
                if let Ok(mut current) = state.url.lock() {
                    *current = url.clone();
                }
                if let Ok(mut bounds) = state.bounds.lock() {
                    *bounds = (x, y, width, height);
                }
                if let Ok(mut current_ua) = state.ua.lock() {
                    *current_ua = ua;
                }
                return Ok(json!({ "ok": true, "label": label, "reused": true, "navigated": navigated }));
            }
        }
        // UA changed (or the child disappeared): destroy and recreate.
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.close();
        }
        *label_guard = None;
    }

    let window = app
        .get_window("main")
        .ok_or_else(|| "找不到主窗口".to_string())?;
    let label = native_label();
    let adblock_reload = parsed.clone();
    let builder = WebviewBuilder::new(label.clone(), WebviewUrl::External(parsed))
        .user_agent(&ua)
        .zoom_hotkeys_enabled(false)
        .on_navigation({
            let app = app.clone();
            move |url| {
                let url = url.to_string();
                if let Ok(mut current) = app.state::<NativeBrowserState>().url.lock() {
                    *current = url.clone();
                }
                let _ = app.emit("native-browser-url", url.clone());
                let _ = app.emit("native-browser-load", json!({ "event": "started", "url": url }));
                true
            }
        })
        .on_page_load({
            let app = app.clone();
            move |_webview, payload| {
                let url = payload.url().to_string();
                let event = match payload.event() {
                    PageLoadEvent::Started => "started",
                    PageLoadEvent::Finished => "finished",
                };
                let _ = app.emit("native-browser-load", json!({ "event": event, "url": url }));
                if matches!(payload.event(), PageLoadEvent::Finished) {
                    if let Ok(mut current) = app.state::<NativeBrowserState>().url.lock() {
                        *current = url.clone();
                    }
                    let _ = app.emit("native-browser-url", url);
                }
            }
        })
        .on_download({
            let app = app.clone();
            move |_webview, event| {
                match event {
                    DownloadEvent::Requested { url, destination } => {
                        let name = destination
                            .file_name()
                            .map(|value| value.to_string_lossy().to_string())
                            .unwrap_or_else(|| "下载文件".to_string());
                        let _ = app.emit(
                            "native-browser-download",
                            json!({
                                "state": "started",
                                "name": name,
                                "url": url.to_string(),
                                "path": destination.to_string_lossy(),
                            }),
                        );
                    }
                    DownloadEvent::Finished { url, path, success } => {
                        let path_text = path
                            .as_ref()
                            .map(|value| value.to_string_lossy().to_string())
                            .unwrap_or_default();
                        let name = path
                            .as_ref()
                            .and_then(|value| value.file_name())
                            .map(|value| value.to_string_lossy().to_string())
                            .unwrap_or_else(|| "下载文件".to_string());
                        let _ = app.emit(
                            "native-browser-download",
                            json!({
                                "state": "finished",
                                "name": name,
                                "url": url.to_string(),
                                "path": path_text,
                                "success": success,
                            }),
                        );
                    }
                    _ => {}
                }
                true
            }
        });
    let webview = window
        .add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(width, height),
        )
        .map_err(|e| format!("创建 WebView2 失败：{e}"))?;
    #[cfg(windows)]
    install_browser_shortcuts(app.clone(), &webview);
    #[cfg(windows)]
    if adblock {
        install_browser_adblock(&webview);
        // Install the request filter before the first document request is useful;
        // re-navigate once so the initial page goes through the handler too.
        let _ = webview.navigate(adblock_reload);
    }
    let hidden = state.hidden.lock().map(|hidden| *hidden).unwrap_or(false);
    if hidden {
        webview
            .set_position(LogicalPosition::new(-10000.0, -10000.0))
            .map_err(|e| e.to_string())?;
        webview
            .set_size(LogicalSize::new(1.0, 1.0))
            .map_err(|e| e.to_string())?;
    } else {
        webview.show().map_err(|e| e.to_string())?;
    }
    *label_guard = Some(label.clone());
    if let Ok(mut current) = state.url.lock() {
        *current = url;
    }
    if let Ok(mut current_ua) = state.ua.lock() {
        *current_ua = ua;
    }
    if let Ok(mut current_adblock) = state.adblock.lock() {
        *current_adblock = adblock;
    }
    if let Ok(mut bounds) = state.bounds.lock() {
        *bounds = (x, y, width, height);
    }
    Ok(json!({ "ok": true, "label": label, "reused": false, "navigated": true }))
}

#[tauri::command]
fn browser_native_bounds(
    app: AppHandle,
    state: State<'_, NativeBrowserState>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<Value, String> {
    let (x, y, width, height) = native_bounds(x, y, width, height);
    let _op = state.op.lock().map_err(|e| e.to_string())?;
    if let Ok(mut bounds) = state.bounds.lock() {
        *bounds = (x, y, width, height);
    }
    if state.hidden.lock().map(|hidden| *hidden).unwrap_or(false) {
        return Ok(json!({ "ok": true, "hidden": true }));
    }
    let label = state.label.lock().ok().and_then(|guard| guard.clone());
    if let Some(label) = label {
        if let Some(webview) = app.get_webview(&label) {
            webview
                .set_position(LogicalPosition::new(x, y))
                .map_err(|e| e.to_string())?;
            webview
                .set_size(LogicalSize::new(width, height))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(json!({ "ok": true }))
}

#[tauri::command]
fn browser_native_hide(app: AppHandle, state: State<'_, NativeBrowserState>) -> Result<(), String> {
    let _op = state.op.lock().map_err(|e| e.to_string())?;
    if let Ok(mut hidden) = state.hidden.lock() {
        *hidden = true;
    }
    let label = state.label.lock().ok().and_then(|guard| guard.clone());
    if let Some(label) = label {
        if let Some(webview) = app.get_webview(&label) {
            // On Windows the child WebView2 sometimes keeps painting above the
            // main WebView after hide(); moving it off-screen is the reliable
            // way to keep settings / context menus visible.
            webview.hide().map_err(|e| e.to_string())?;
            webview
                .set_position(LogicalPosition::new(-10000.0, -10000.0))
                .map_err(|e| e.to_string())?;
            webview
                .set_size(LogicalSize::new(1.0, 1.0))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn browser_native_show(app: AppHandle, state: State<'_, NativeBrowserState>) -> Result<(), String> {
    let _op = state.op.lock().map_err(|e| e.to_string())?;
    if let Ok(mut hidden) = state.hidden.lock() {
        *hidden = false;
    }
    let bounds = state
        .bounds
        .lock()
        .map(|bounds| *bounds)
        .unwrap_or((0.0, 0.0, 1.0, 1.0));
    let label = state.label.lock().ok().and_then(|guard| guard.clone());
    if let Some(label) = label {
        if let Some(webview) = app.get_webview(&label) {
            webview
                .set_position(LogicalPosition::new(bounds.0, bounds.1))
                .map_err(|e| e.to_string())?;
            webview
                .set_size(LogicalSize::new(bounds.2, bounds.3))
                .map_err(|e| e.to_string())?;
            webview.show().map_err(|e| e.to_string())?;
            let _ = webview.eval("window.dispatchEvent(new Event('resize'))");
        }
    }
    Ok(())
}

#[tauri::command]
fn browser_native_close(app: AppHandle, state: State<'_, NativeBrowserState>) -> Result<(), String> {
    let _op = state.op.lock().map_err(|e| e.to_string())?;
    close_native_browser(&app, &state);
    if let Ok(mut hidden) = state.hidden.lock() {
        *hidden = false;
    }
    if let Ok(mut adblock) = state.adblock.lock() {
        *adblock = false;
    }
    if let Ok(mut url) = state.url.lock() {
        url.clear();
    }
    if let Ok(mut ua) = state.ua.lock() {
        ua.clear();
    }
    Ok(())
}

#[tauri::command]
fn browser_native_eval(
    app: AppHandle,
    state: State<'_, NativeBrowserState>,
    script: String,
) -> Result<(), String> {
    let _op = state.op.lock().map_err(|e| e.to_string())?;
    let label = state.label.lock().ok().and_then(|guard| guard.clone());
    if let Some(label) = label {
        if let Some(webview) = app.get_webview(&label) {
            webview.eval(script).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn browser_native_zoom(
    app: AppHandle,
    state: State<'_, NativeBrowserState>,
    scale: f64,
) -> Result<(), String> {
    let _op = state.op.lock().map_err(|e| e.to_string())?;
    let label = state.label.lock().ok().and_then(|guard| guard.clone());
    if let Some(label) = label {
        if let Some(webview) = app.get_webview(&label) {
            webview
                .set_zoom(scale.clamp(0.25, 3.0))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn fetch_url(url: String, max_chars: Option<usize>) -> Result<Value, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("只支持 http/https URL".to_string());
    }
    let mut cmd = Command::new("curl");
    cmd.args([
        "-sS",
        "-L",
        "--compressed",
        "--max-time",
        "25",
        "-A",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        &url,
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let output = cmd.output().map_err(|e| format!("运行 curl 失败：{e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }
    let html = String::from_utf8_lossy(&output.stdout).to_string();
    let title = extract_html_title(&html);
    let mut text = html_to_text(&html);
    let limit = max_chars.unwrap_or(18000).clamp(1000, 60000);
    if text.chars().count() > limit {
        text = text.chars().take(limit).collect::<String>();
        text.push_str("\n\n[网页内容已截断]");
    }
    Ok(json!({
        "url": url,
        "title": title,
        "text": text,
    }))
}

fn extract_html_title(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let Some(start) = lower.find("<title") else {
        return String::new();
    };
    let Some(open_end) = lower[start..].find('>') else {
        return String::new();
    };
    let body_start = start + open_end + 1;
    let Some(close) = lower[body_start..].find("</title>") else {
        return String::new();
    };
    decode_html_entities(html[body_start..body_start + close].trim())
}

fn strip_html_block(source: &str, tag: &str) -> String {
    let mut current = source.to_string();
    loop {
        let lower = current.to_ascii_lowercase();
        let Some(start) = lower.find(&format!("<{tag}")) else {
            break;
        };
        let Some(open_end) = lower[start..].find('>') else {
            break;
        };
        let body_start = start + open_end + 1;
        let Some(close) = lower[body_start..].find(&format!("</{tag}>")) else {
            break;
        };
        let end = body_start + close + format!("</{tag}>").len();
        current.replace_range(start..end, " ");
    }
    current
}

fn decode_html_entities(value: &str) -> String {
    value
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
}

fn html_to_text(html: &str) -> String {
    let mut source = html.to_string();
    for tag in ["script", "style", "noscript", "svg", "template"] {
        source = strip_html_block(&source, tag);
    }
    for tag in [
        "</p>", "</div>", "</h1>", "</h2>", "</h3>", "</h4>", "</li>",
        "</tr>", "</section>", "</article>", "<br>", "<br/>", "<br />",
        "<li>", "<h1>", "<h2>", "<h3>", "<h4>",
    ] {
        source = source.replace(tag, "\n");
    }
    let mut out = String::new();
    let mut in_tag = false;
    for ch in source.chars() {
        if ch == '<' {
            in_tag = true;
            continue;
        }
        if ch == '>' {
            in_tag = false;
            continue;
        }
        if !in_tag {
            out.push(ch);
        }
    }
    let text = decode_html_entities(&out);
    let mut lines = Vec::new();
    for line in text.lines() {
        let clean = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if !clean.is_empty() {
            lines.push(clean);
        }
    }
    lines.join("\n")
}

#[tauri::command]
fn http_post_json(url: String, payload: Value) -> Result<Value, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("只支持 http/https URL".to_string());
    }
    let body = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
    let mut cmd = Command::new("curl");
    cmd.args([
        "-sS",
        "-f",
        "-L",
        "--max-time",
        "20",
        "-X",
        "POST",
        "-H",
        "Content-Type: application/json",
        "--data-binary",
        "@-",
        &url,
    ]);
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd.spawn().map_err(|e| format!("运行 curl 失败：{e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(body.as_bytes())
            .map_err(|e| format!("写入请求体失败：{e}"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("等待 curl 失败：{e}"))?;
    Ok(json!({
        "ok": out.status.success(),
        "code": out.status.code(),
        "stdout": String::from_utf8_lossy(&out.stdout),
        "stderr": String::from_utf8_lossy(&out.stderr),
    }))
}

#[tauri::command]
fn pi_run_once(
    app: AppHandle,
    prompt: String,
    workspace: Option<String>,
    model: Option<String>,
) -> Result<Value, String> {
    let launch = resolve_launch(&app);
    let mut cmd = Command::new(&launch.program);
    configure_pi_command(&mut cmd, &launch);
    cmd.args(&launch.prefix);
    cmd.arg("-p").arg(&prompt).arg("--no-session");
    if let Some(m) = model.filter(|m| !m.trim().is_empty()) {
        cmd.arg("--model").arg(m);
    }
    if let Some(ws) = workspace.filter(|w| !w.trim().is_empty()) {
        cmd.current_dir(ws);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd.output().map_err(|e| format!("启动 pi 失败：{e}"))?;
    Ok(json!({
        "ok": out.status.success(),
        "code": out.status.code(),
        "stdout": String::from_utf8_lossy(&out.stdout),
        "stderr": String::from_utf8_lossy(&out.stderr),
    }))
}

fn is_skipped_dir(name: &str) -> bool {
    matches!(
        name,
        "node_modules" | "target" | ".git" | ".next" | "dist" | "build" | ".cache"
    )
}

fn collect_artifacts(
    dir: &PathBuf,
    depth: usize,
    max_depth: usize,
    out: &mut Vec<Value>,
    limit: usize,
) {
    if depth > max_depth || out.len() >= limit {
        return;
    }
    let Ok(reader) = fs::read_dir(dir) else {
        return;
    };
    for entry in reader.flatten() {
        if out.len() >= limit {
            break;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            if !is_skipped_dir(&name) {
                collect_artifacts(&path, depth + 1, max_depth, out, limit);
            }
            continue;
        }
        if !meta.is_file() {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        let is_image = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp"]
            .iter()
            .any(|ext| lower.ends_with(ext));
        let is_text = !is_image
            && [
                ".rs", ".ts", ".tsx", ".js", ".jsx", ".json", ".md", ".txt", ".toml", ".yaml",
                ".yml", ".css", ".html", ".csv", ".log", ".sh", ".ps1", ".py",
            ]
            .iter()
            .any(|ext| lower.ends_with(ext));
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        out.push(json!({
            "path": path.to_string_lossy(),
            "name": name,
            "dir": dir.to_string_lossy(),
            "size": meta.len(),
            "modified": modified,
            "isImage": is_image,
            "isText": is_text,
        }));
    }
}

#[tauri::command]
fn list_artifacts(root: String, limit: Option<usize>) -> Result<Vec<Value>, String> {
    let path = PathBuf::from(&root);
    if !path.is_dir() {
        return Err(format!("不是目录：{root}"));
    }
    let cap = limit.unwrap_or(300).min(2000);
    let mut out = Vec::new();
    collect_artifacts(&path, 0, 4, &mut out, cap);
    out.sort_by(|a, b| {
        let am = a.get("modified").and_then(|v| v.as_u64()).unwrap_or(0);
        let bm = b.get("modified").and_then(|v| v.as_u64()).unwrap_or(0);
        bm.cmp(&am)
    });
    Ok(out)
}

#[tauri::command]
fn pi_cli(app: AppHandle, args: Vec<String>) -> Result<Value, String> {
    let launch = resolve_launch(&app);
    let mut cmd = Command::new(&launch.program);
    configure_pi_command(&mut cmd, &launch);
    cmd.args(&launch.prefix).args(&args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd.output().map_err(|e| format!("运行 pi 失败：{e}"))?;
    Ok(json!({
        "ok": out.status.success(),
        "code": out.status.code(),
        "stdout": String::from_utf8_lossy(&out.stdout),
        "stderr": String::from_utf8_lossy(&out.stderr),
    }))
}

#[tauri::command]
fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let mut entries = Vec::new();
    let reader = fs::read_dir(&path).map_err(|e| e.to_string())?;
    for entry in reader.flatten() {
        let file_name = entry.file_name().to_string_lossy().to_string();
        let full = entry.path();
        let meta = entry.metadata();
        let (is_dir, is_symlink, error) = match &meta {
            Ok(m) => (m.is_dir(), m.file_type().is_symlink(), None),
            Err(e) => (false, false, Some(e.to_string())),
        };
        entries.push(DirEntry {
            name: file_name,
            path: full.to_string_lossy().to_string(),
            is_dir,
            is_symlink,
            error,
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

fn main() {
    #[cfg(windows)]
    {
        let mut args = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
        let mut extras = vec![
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--disable-backgrounding-occluded-windows",
        ];
        if !args.contains("--disable-features=") {
            extras.push("--disable-features=CalculateNativeWinOcclusion");
        }
        for extra in extras {
            if !args.split_whitespace().any(|item| item == extra) {
                if !args.is_empty() {
                    args.push(' ');
                }
                args.push_str(extra);
            }
        }
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", args);
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // A second launch must focus the existing window instead of creating
            // another WebView2 environment for the same app-data directory.
            if let Some(window) = app.get_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            // Center inside the monitor work area instead of the full screen, so
            // the bottom status bar does not hide behind the Windows taskbar.
            if let Some(window) = app.get_window("main") {
                if let Ok(Some(monitor)) = window.current_monitor() {
                    if let Ok(size) = window.outer_size() {
                        let work = monitor.work_area();
                        let x = work.position.x
                            + ((work.size.width as i32 - size.width as i32) / 2).max(0);
                        let y = work.position.y
                            + ((work.size.height as i32 - size.height as i32) / 2).max(0);
                        let _ = window.set_position(PhysicalPosition::new(x, y));
                    }
                }
            }
            Ok(())
        })
        .manage(RpiState::default())
        .manage(PtyState::default())
        .manage(NativeBrowserState::default())
        .invoke_handler(tauri::generate_handler![
            rpi_start,
            rpi_send,
            rpi_stop,
            rpi_info,
            read_settings,
            save_settings,
            read_personal_context,
            save_personal_context,
            read_models_config,
            save_models_config,
            read_pi_config,
            save_pi_config,
            save_pi_resource,
            read_pi_prompt,
            save_pi_prompt,
            list_provider_models,
            enhance_prompt,
            home_dir,
            list_dir,
            pick_folder,
            pick_session_file,
            export_session_jsonl,
            export_markdown,
            open_path,
            reveal_path,
            read_text_file,
            preview_file,
            cleanup_preview_dir,
            read_project_instructions,
            write_project_instructions,
            git_status,
            git_diff,
            git_worktrees,
            git_branches,
            git_worktree_add,
            git_worktree_remove,
            http_post_json,
            frame_policy,
            fetch_url,
            browser_native_open,
            browser_native_bounds,
            browser_native_hide,
            browser_native_show,
            browser_native_close,
            adblock_state,
            save_adblock_settings,
            adblock_refresh,
            browser_native_eval,
            browser_native_zoom,
            pty_start,
            pty_write,
            pty_resize,
            pty_stop,
            snapshot_workspace,
            list_checkpoints,
            diff_checkpoint,
            restore_checkpoint,
            delete_checkpoint,
            npm_search,
            pi_packages,
            pi_run_once,
            list_artifacts,
            pi_cli
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                if let Some(state) = window.try_state::<RpiState>() {
                    stop_inner(&state);
                }
                window.app_handle().exit(0);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Rpi Hermes");
}
