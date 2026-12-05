import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  KeyRound,
  Plus,
  RefreshCw,
  RotateCw,
  Save,
  Server,
  Settings2,
} from 'lucide-react';

const FILES = [
  { id: 'settings', label: 'settings.json', hint: '模型默认值、工具、压缩、重试和网络' },
  { id: 'keybindings', label: 'keybindings.json', hint: 'pi 终端 TUI 与应用的命名快捷键' },
  { id: 'mcp', label: 'mcp.json', hint: 'MCP 服务器（stdio 或 streamable HTTP）' },
];

const THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const TREE_FILTERS = ['default', 'no-tools', 'user-only', 'labeled-only', 'all'];
const SHARE_TARGETS = ['auto', 'gist', 'radius'];
const CACHE_MODES = ['off', 'streaming', 'idle'];

const EMPTY_FILE = { text: '{}', path: '', exists: false };

function readPath(object, path, fallback) {
  let cursor = object;
  for (const part of path.split('.')) {
    if (!cursor || typeof cursor !== 'object' || !(part in cursor)) return fallback;
    cursor = cursor[part];
  }
  return cursor === undefined || cursor === null ? fallback : cursor;
}

function writePath(object, path, value) {
  const next = JSON.parse(JSON.stringify(object || {}));
  const parts = path.split('.');
  let cursor = next;
  for (const part of parts.slice(0, -1)) {
    if (!cursor[part] || typeof cursor[part] !== 'object' || Array.isArray(cursor[part])) cursor[part] = {};
    cursor = cursor[part];
  }
  cursor[parts[parts.length - 1]] = value;
  return next;
}

function splitList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function splitArgs(value) {
  const matches = String(value || '').match(/"[^"]*"|'[^']*'|\S+/g) || [];
  return matches.map((item) => item.replace(/^["']|["']$/g, '')).filter(Boolean);
}

export default function PiConfigPanel({ onRestart }) {
  const [tab, setTab] = useState('settings');
  const [files, setFiles] = useState(Object.fromEntries(FILES.map((file) => [file.id, EMPTY_FILE])));
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  const [mcpForm, setMcpForm] = useState({ name: '', transport: 'stdio', command: '', args: '', url: '', description: '' });
  const [mcpTest, setMcpTest] = useState('');

  const load = async () => {
    setLoading(true);
    setStatus('');
    try {
      const entries = await Promise.all(FILES.map(async (file) => {
        const value = await invoke('read_pi_config', { kind: file.id });
        return [file.id, { text: value?.text || '{}', path: value?.path || '', exists: Boolean(value?.exists) }];
      }));
      setFiles(Object.fromEntries(entries));
    } catch (err) {
      setStatus(`读取 pi 配置失败：${err?.message || err}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const settings = useMemo(() => {
    try { return JSON.parse(files.settings.text || '{}'); } catch { return null; }
  }, [files.settings.text]);

  const settingsError = (() => {
    if (!files.settings.text.trim()) return '';
    try { JSON.parse(files.settings.text); return ''; } catch (err) { return err.message; }
  })();

  const updateSettings = (path, value) => {
    if (!settings) return;
    const next = writePath(settings, path, value);
    setFiles((prev) => ({
      ...prev,
      settings: { ...prev.settings, text: JSON.stringify(next, null, 2) },
    }));
  };

  const save = async (kind, restart = false) => {
    setBusy(true);
    setStatus('');
    try {
      await invoke('save_pi_config', { kind, text: files[kind].text || '{}' });
      if (restart) {
        setStatus('保存成功；正在重启 pi…');
        onRestart?.();
      } else {
        await load();
        setStatus('已保存；新会话或重启 pi 后生效。');
      }
    } catch (err) {
      setStatus(`保存失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const format = (kind) => {
    try {
      const formatted = JSON.stringify(JSON.parse(files[kind].text || '{}'), null, 2);
      setFiles((prev) => ({ ...prev, [kind]: { ...prev[kind], text: formatted } }));
      setStatus('已格式化 JSON');
    } catch (err) {
      setStatus(`JSON 语法错误：${err.message}`);
    }
  };

  const addMcp = async () => {
    const name = mcpForm.name.trim();
    if (!/^[A-Za-z0-9_-]+$/.test(name)) {
      setStatus('MCP 名称只能包含字母、数字、_ 和 -');
      return;
    }
    let doc;
    try { doc = JSON.parse(files.mcp.text || '{}'); } catch (err) {
      setStatus(`mcp.json 语法错误：${err.message}`);
      return;
    }
    const servers = doc.mcpServers && typeof doc.mcpServers === 'object' ? doc.mcpServers : {};
    if (mcpForm.transport === 'http') {
      if (!mcpForm.url.trim()) {
        setStatus('HTTP MCP 需要 URL');
        return;
      }
      servers[name] = {
        url: mcpForm.url.trim(),
        ...(mcpForm.description.trim() ? { description: mcpForm.description.trim() } : {}),
      };
    } else {
      if (!mcpForm.command.trim()) {
        setStatus('stdio MCP 需要命令');
        return;
      }
      servers[name] = {
        command: mcpForm.command.trim(),
        args: splitArgs(mcpForm.args),
        ...(mcpForm.description.trim() ? { description: mcpForm.description.trim() } : {}),
      };
    }
    const next = JSON.stringify({ ...doc, mcpServers: servers }, null, 2);
    setFiles((prev) => ({ ...prev, mcp: { ...prev.mcp, text: next } }));
    setMcpForm({ name: '', transport: 'stdio', command: '', args: '', url: '', description: '' });
    setStatus('已加入 mcp.json 草稿，点“保存 MCP”后写入。');
  };

  const testMcp = async () => {
    setMcpTest('检查中…');
    try {
      const out = await invoke('pi_cli', { args: ['mcp', 'list', '--json'] });
      setMcpTest(String(out?.stdout || out?.stderr || '（无输出）').replace(/\x1b\[[0-9;]*m/g, '').trim() || '（无 MCP 服务器）');
    } catch (err) {
      setMcpTest(String(err?.message || err));
    }
  };

  const active = files[tab] || EMPTY_FILE;
  const mcpCount = (() => {
    try {
      const doc = JSON.parse(files.mcp.text || '{}');
      return Object.keys(doc.mcpServers || {}).length;
    } catch { return 0; }
  })();

  return (
    <div className="pi-config">
      <div className="pi-config-tabs">
        {FILES.map((file) => (
          <button key={file.id} className={`pi-config-tab ${tab === file.id ? 'active' : ''}`} onClick={() => { setTab(file.id); setStatus(''); }}>
            {file.id === 'settings' ? <Settings2 size={12} /> : file.id === 'keybindings' ? <KeyRound size={12} /> : <Server size={12} />}
            {file.label}
            {file.id === 'mcp' && mcpCount ? <small>{mcpCount}</small> : null}
          </button>
        ))}
        <button className="btn ghost pi-config-refresh" onClick={load} disabled={loading}><RefreshCw size={12} className={loading ? 'spin' : ''} /> 重新读取</button>
      </div>

      <div className="pi-config-path">
        <code className="wrap">{active.path || '读取中…'}</code>
        <button className="btn ghost" onClick={() => active.path && invoke('open_path', { path: active.path }).catch(() => {})}>打开文件</button>
      </div>

      {tab === 'settings' ? (
        <>
          {settingsError ? <div className="page-error">settings.json 解析错误：{settingsError}</div> : null}
          <div className="pi-config-grid">
            <label className="field-label">默认 Provider
              <input className="field-input mono" value={readPath(settings, 'defaultProvider', '')} onChange={(e) => updateSettings('defaultProvider', e.target.value)} placeholder="例如 opendesign（留空自动选择）" disabled={!settings} spellCheck={false} />
            </label>
            <label className="field-label">默认模型
              <input className="field-input mono" value={readPath(settings, 'defaultModel', '')} onChange={(e) => updateSettings('defaultModel', e.target.value)} placeholder="例如 deepseek-v4.1-flash" disabled={!settings} spellCheck={false} />
            </label>
            <label className="field-label">默认思考强度
              <select className="field-input" value={readPath(settings, 'defaultThinkingLevel', 'medium')} onChange={(e) => updateSettings('defaultThinkingLevel', e.target.value)} disabled={!settings}>
                {THINKING.map((level) => <option key={level} value={level}>{level}</option>)}
              </select>
            </label>
            <label className="field-label">模型循环范围
              <input className="field-input mono" value={(readPath(settings, 'enabledModels', []) || []).join(', ')} onChange={(e) => updateSettings('enabledModels', splitList(e.target.value))} placeholder="例如 deepseek/*, openai/gpt-*（留空=全部）" disabled={!settings} spellCheck={false} />
            </label>
            <label className="field-label">默认工具
              <input className="field-input mono" value={(readPath(settings, 'defaultTools', []) || []).join(', ')} onChange={(e) => updateSettings('defaultTools', splitList(e.target.value))} placeholder="read, bash, edit, write；可用 +tool / -tool" disabled={!settings} spellCheck={false} />
            </label>
            <label className="field-label">会话分享目的地
              <select className="field-input" value={readPath(settings, 'sessionShareDestination', 'auto')} onChange={(e) => updateSettings('sessionShareDestination', e.target.value)} disabled={!settings}>
                {SHARE_TARGETS.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="field-label">排队引导模式
              <select className="field-input" value={readPath(settings, 'steeringMode', 'one-at-a-time')} onChange={(e) => updateSettings('steeringMode', e.target.value)} disabled={!settings}>
                <option value="one-at-a-time">one-at-a-time</option>
                <option value="all">all</option>
              </select>
            </label>
            <label className="field-label">排队后续模式
              <select className="field-input" value={readPath(settings, 'followUpMode', 'one-at-a-time')} onChange={(e) => updateSettings('followUpMode', e.target.value)} disabled={!settings}>
                <option value="one-at-a-time">one-at-a-time</option>
                <option value="all">all</option>
              </select>
            </label>
            <label className="field-label">/tree 初始过滤
              <select className="field-input" value={readPath(settings, 'treeFilterMode', 'default')} onChange={(e) => updateSettings('treeFilterMode', e.target.value)} disabled={!settings}>
                {TREE_FILTERS.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="field-label">项目信任
              <select className="field-input" value={readPath(settings, 'defaultProjectTrust', 'ask')} onChange={(e) => updateSettings('defaultProjectTrust', e.target.value)} disabled={!settings}>
                <option value="ask">ask（RPC 模式跳过项目资源）</option>
                <option value="always">always（信任 .pi 资源）</option>
                <option value="never">never（拒绝）</option>
              </select>
            </label>
            <label className="field-label">缓存预热
              <select className="field-input" value={readPath(settings, 'cacheWarming', 'idle')} onChange={(e) => updateSettings('cacheWarming', e.target.value)} disabled={!settings}>
                {CACHE_MODES.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="field-label">HTTP 代理
              <input className="field-input mono" value={readPath(settings, 'httpProxy', '')} onChange={(e) => updateSettings('httpProxy', e.target.value)} placeholder="http://127.0.0.1:7890（留空=不设置）" disabled={!settings} spellCheck={false} />
            </label>
          </div>

          <div className="pi-config-checks">
            <label><input type="checkbox" checked={Boolean(readPath(settings, 'hideThinkingBlock', false))} onChange={(e) => updateSettings('hideThinkingBlock', e.target.checked)} disabled={!settings} /> 隐藏思考块</label>
            <label><input type="checkbox" checked={readPath(settings, 'compaction.enabled', true) !== false} onChange={(e) => updateSettings('compaction.enabled', e.target.checked)} disabled={!settings} /> 自动压缩上下文</label>
            <label><input type="checkbox" checked={readPath(settings, 'retry.enabled', true) !== false} onChange={(e) => updateSettings('retry.enabled', e.target.checked)} disabled={!settings} /> 自动重试</label>
            <label><input type="checkbox" checked={readPath(settings, 'images.autoResize', true) !== false} onChange={(e) => updateSettings('images.autoResize', e.target.checked)} disabled={!settings} /> 自动缩放图片</label>
            <label><input type="checkbox" checked={Boolean(readPath(settings, 'images.blockImages', false))} onChange={(e) => updateSettings('images.blockImages', e.target.checked)} disabled={!settings} /> 禁止发送图片</label>
          </div>

          <div className="pi-config-grid pi-config-numbers">
            <label className="field-label">压缩保留 token
              <input type="number" min="0" className="field-input mono" value={readPath(settings, 'compaction.reserveTokens', 16384)} onChange={(e) => updateSettings('compaction.reserveTokens', Number(e.target.value) || 0)} disabled={!settings} />
            </label>
            <label className="field-label">压缩保留最近 token
              <input type="number" min="0" className="field-input mono" value={readPath(settings, 'compaction.keepRecentTokens', 20000)} onChange={(e) => updateSettings('compaction.keepRecentTokens', Number(e.target.value) || 0)} disabled={!settings} />
            </label>
            <label className="field-label">重试次数
              <input type="number" min="0" className="field-input mono" value={readPath(settings, 'retry.maxRetries', 3)} onChange={(e) => updateSettings('retry.maxRetries', Number(e.target.value) || 0)} disabled={!settings} />
            </label>
            <label className="field-label">重试基础延迟 ms
              <input type="number" min="0" className="field-input mono" value={readPath(settings, 'retry.baseDelayMs', 2000)} onChange={(e) => updateSettings('retry.baseDelayMs', Number(e.target.value) || 0)} disabled={!settings} />
            </label>
          </div>

          <details className="settings-advanced" open={Boolean(settingsError)}>
            <summary>原始 settings.json</summary>
            <textarea
              className="settings-json pi-config-json"
              value={files.settings.text}
              onChange={(e) => setFiles((prev) => ({ ...prev, settings: { ...prev.settings, text: e.target.value } }))}
              spellCheck={false}
            />
          </details>
        </>
      ) : tab === 'mcp' ? (
        <>
          <div className="mcp-add-box">
            <div className="page-section-head"><Server size={13} /> 快速添加 MCP 服务器</div>
            <div className="mcp-add-grid">
              <label className="field-label">名称<input className="field-input mono" value={mcpForm.name} onChange={(e) => setMcpForm({ ...mcpForm, name: e.target.value })} placeholder="filesystem" spellCheck={false} /></label>
              <label className="field-label">传输
                <select className="field-input" value={mcpForm.transport} onChange={(e) => setMcpForm({ ...mcpForm, transport: e.target.value })}>
                  <option value="stdio">stdio（本地命令）</option>
                  <option value="http">streamable HTTP</option>
                </select>
              </label>
              {mcpForm.transport === 'http' ? (
                <label className="field-label mcp-wide">URL<input className="field-input mono" value={mcpForm.url} onChange={(e) => setMcpForm({ ...mcpForm, url: e.target.value })} placeholder="https://example.com/mcp" spellCheck={false} /></label>
              ) : (
                <>
                  <label className="field-label">命令<input className="field-input mono" value={mcpForm.command} onChange={(e) => setMcpForm({ ...mcpForm, command: e.target.value })} placeholder="npx" spellCheck={false} /></label>
                  <label className="field-label">参数<input className="field-input mono" value={mcpForm.args} onChange={(e) => setMcpForm({ ...mcpForm, args: e.target.value })} placeholder="-y @modelcontextprotocol/server-filesystem ." spellCheck={false} /></label>
                </>
              )}
              <label className="field-label mcp-wide">描述（可选）<input className="field-input" value={mcpForm.description} onChange={(e) => setMcpForm({ ...mcpForm, description: e.target.value })} placeholder="Read and search project files" /></label>
            </div>
            <div className="settings-actions">
              <button className="btn secondary" onClick={addMcp}><Plus size={13} /> 加入草稿</button>
              <button className="btn ghost" onClick={testMcp}><RefreshCw size={13} /> 测试连接</button>
              <span className="settings-hint">参数按逗号分隔；OAuth 服务器可先写入 URL，再用终端执行 <code>pi mcp login &lt;name&gt;</code>。</span>
            </div>
            {mcpTest ? <pre className="settings-pre">{mcpTest}</pre> : null}
          </div>
          <textarea
            className="settings-json pi-config-json"
            value={files.mcp.text}
            onChange={(e) => setFiles((prev) => ({ ...prev, mcp: { ...prev.mcp, text: e.target.value } }))}
            spellCheck={false}
            placeholder={'{\n  "mcpServers": {\n    "filesystem": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-filesystem", "."]\n    }\n  }\n}'}
          />
        </>
      ) : (
        <>
          <div className="settings-hint">
            键位动作来自 pi 的 keybindings 文档，例如 <code>app.session.new</code>、<code>app.model.select</code>、<code>tui.input.submit</code>。
            桌面窗口使用自己的快捷键；此文件主要影响终端里的 pi TUI。
          </div>
          <textarea
            className="settings-json pi-config-json"
            value={files.keybindings.text}
            onChange={(e) => setFiles((prev) => ({ ...prev, keybindings: { ...prev.keybindings, text: e.target.value } }))}
            spellCheck={false}
            placeholder={'{\n  "$schema": "https://pi.dev/schemas/keybindings.schema.json",\n  "app.session.new": "ctrl+shift+n"\n}'}
          />
        </>
      )}

      <div className="settings-actions pi-config-actions">
        <button className="btn primary" onClick={() => save(tab)} disabled={busy || Boolean(settingsError && tab === 'settings')}>
          <Save size={13} /> 保存 {FILES.find((file) => file.id === tab)?.label || '配置'}
        </button>
        <button className="btn secondary" onClick={() => save(tab, true)} disabled={busy || Boolean(settingsError && tab === 'settings')}>
          <RotateCw size={13} /> 保存并重启 pi
        </button>
        <button className="btn ghost" onClick={() => format(tab)}>格式化 JSON</button>
        <button className="btn ghost" onClick={() => active.path && invoke('reveal_path', { path: active.path }).catch(() => {})}>在文件夹中显示</button>
        <span className="settings-hint">保存后重启 pi，设置与资源列表生效。</span>
      </div>
      {status ? <div className="settings-msg">{status}</div> : null}
    </div>
  );
}
