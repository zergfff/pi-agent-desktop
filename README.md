# PI Agent

A Windows-first, Tauri 2 desktop shell for the official [pi coding agent](https://github.com/earendil-works/pi).

**Download:** [PI Agent v0.1.0 — Windows x64 installer](https://github.com/zergfff/pi-agent-desktop/releases/tag/v0.1.0). The release installer bundles Node.js and the pi CLI; no separate Node/pi install is required.

This is an early local prototype with a Hermes-Agent-inspired UI: no account, no subscription, no cloud sync. It spawns `pi --mode rpc` as a child process and renders its JSONL events. Because the backend is the official Node CLI, pi's TypeScript extensions, `pi install` packages, `mcp.json` servers, skills, prompts and themes all work.

## Features

- Hermes-style neutral dark three-pane layout (237px session rail, 248px file/terminal rail, 34px tab strip, 20px status bar)
- Multi-tab sessions, new tab, close tab, session switching and history reload
- **配置档案**: the sidebar footer now mirrors Hermes' profile rail — a current-profile pill with a switcher, and a **+** that creates and opens a new profile; each profile keeps its own session list, selected model and workspace (the plus is no longer a second "new session" button)
- Session list with pinned groups, search, `加载更多历史` pagination and a portal-based row menu so rename/pin/fork/archive/delete stay reachable past the first page
- Streaming assistant text, thinking deltas and token/context usage
- Official pi tool events (bash/read/edit/write/extensions) as compact expandable rows
- Workspace pages mirroring Hermes navigation:
  - **项目**: local project registry with folder picker, rename, delete, recent-open tracking, one-click workspace switching, Pi-session import and an AGENTS.md project-memory editor
  - **看板**: local multi-agent Kanban board with four stages, drag/drop, assignee, priority, task dispatch into a new agent session and persisted tasks
  - **技能与工具**: pi skills, prompt templates, extension commands, built-in/recent tools, MCP status and installed packages; click a skill/command to insert it into the composer, or create a new skill/prompt template in place
  - **消息平台**: per-platform Webhook forwarding (Telegram Bot, Discord, Slack, WeCom, Feishu, custom) with a test button; final assistant replies are forwarded after the agent settles
  - **产物**: recent workspace files with text preview, external open and open-folder actions
  - **定时任务**: persisted jobs that run `pi -p` in a fresh process on an interval or daily schedule while the app is open, with run-now and output history
  - **工作区**: checkpoint snapshots, a Git review tab (branch, changed files, staged/unstaged diff) and a Git worktree manager (list/create/open/delete)
- **Command palette**: `Ctrl+K` searches sessions, pages and actions (new session, settings, workspace switch, restart); arrow keys and Enter navigate
- **Session fork**: the session row menu can fork a persisted Pi session into a new tab, preserving its transcript
- **Resizable panes**: drag the left/right sidebars and the file-tree/terminal divider; double-click resets; widths persist
- **计划模式**: the bundled official `plan-mode` extension is loaded automatically; the composer **计划** control toggles read-only exploration, disables edit/write tools, and surfaces plan/todo widgets.
- **目标模式**: the composer **目标** control pre-fills the `/goal` command; install the `@narumitw/pi-goal` package from the marketplace (or `pi install npm:@narumitw/pi-goal`) for persistent single-objective runs with pause/resume/history.
- **子代理**: the bundled official `subagent` extension is loaded automatically; four agent definitions (`scout`, `planner`, `reviewer`, `worker`) are seeded under `~/.pi/agent/agents`, and can be delegated to by name or with `/implement` prompt templates.
- **市场**: the 技能与工具 → 市场 tab searches the npm registry for pi extensions and installs them with one click.
- **终端**: a real xterm.js PowerShell/PTY shell in the right rail (`pty_start`/`pty_write`/`pty_resize`/`pty_stop` on the Rust side), with restart and clear controls.
- **@ 文件引用**: the composer `@` button opens a workspace file picker and inserts a relative `@path` reference.
- **扩展管理**: the 技能与工具 page can install/remove/update pi packages with `pi install`, `pi remove` and `pi update --extensions`.
- Status-bar right-click menu to show/hide context usage, percentage, status, throughput and version (persisted); titlebar **切换状态栏** hides the whole bar
- In-app **浏览器** panel: native WebView2 child view (not iframe) with multiple tabs, address bar, back/forward/reload, per-tab zoom, bottom status bar (load state, viewport, page zoom, Downloads with finished-file reveal) and open-in-system-browser
- Native browser defaults to a portrait-width panel with a mobile iPhone UA; the toolbar’s monitor/phone icon switches between mobile and desktop UA (persisted)
- Native browser address bar follows in-page link navigation and redirects, not only explicit address-bar entries
- Keyboard shortcuts are documented on the new-tab page instead of a separate toolbar popover
- X-Frame-Options/CSP sites such as BBC and QQ render in the native WebView2 view instead of showing the old iframe-blocked notice
- If native WebView2 cannot be created, the panel falls back to the previous iframe implementation with the blocked-site notice
- Browser tabs and keyboard shortcuts: `Ctrl+T` new tab, `Ctrl+W` close, `Ctrl+Shift+T` reopen, `Ctrl+L` address, `Ctrl+R` reload, `Ctrl+Tab` switch, `Ctrl+1–9` select, `Alt+←/→` history, `Ctrl+Enter` complete a bare name as `www.<name>.com`, `Ctrl +/-`/`Ctrl+0` page zoom
- Browser zoom control with per-tab 50%–200% zoom and reset
- Optional browser ad blocking in Settings → 浏览器, with manual domain/ABP/hosts rules and online EasyList, AdGuard and hosts lists cached locally; legacy `%APPDATA%\com.local.rpihermes\adblock.txt` still works
- URL normalization for `@url:` mentions, pasted sentences, backticks and Chinese punctuation; sites that block iframe embedding (for example `www.qq.com`) render through native WebView2, with an external-browser fallback only if native creation fails
- “打开/访问 + URL” prompts automatically open the URL in the in-app browser while still sending the prompt to the agent
- URL-aware reading: when a prompt contains a URL and asks to look, read, summarize or check news, the desktop host fetches the page through Rust (`curl` + HTML-to-text), appends a hidden `[网页正文]` context block to the model request, and tells the model not to claim it has no browsing tool; the visible user message stays unchanged
- Sites that block iframe embedding can still be summarized because content reading is independent of the browser frame
- Markdown links and assistant website links open in the in-app browser by default; launching `cmd start`/system browser is reserved for the explicit external button
- File preview with text, Markdown, image, HTML and PDF rendering (UTF-8 text / data-URL frames)
- **PDF viewer**: PDFs render with pdf.js, including a transparent text layer for native text selection/copy, page navigation, fit-width zoom, and right-button drag panning without opening the browser context menu
- **Large image/PDF preview**: images and PDFs stream from a localhost range server instead of base64 data URLs, so large files open in the embedded viewer without the old byte cap
- **Preview compatibility**: Markdown/TXT (UTF-8, UTF-16, GB18030), **DOCX/ODT/RTF/PPTX** text preview with local parsing for modern OOXML, plus Office PDF conversion for legacy `.doc/.ppt/.rtf/.wps` formats when available; XLSX/XLS/ODS/CSV tables, **TIFF/TIF** multi-page decoding with UTIF, ZIP/RAR/7z/TAR archives extracted into a temporary folder and browsed like a normal directory; **EPUB** (chapter TOC and page turning via epub.js), **DjVu** (WASM page rendering with page/zoom controls) and **draw.io** (`.drawio`/`.dio` XML rendered with the bundled draw.io viewer) are also supported; WPS-native `.wps/.et/.dps` are attempted through the same Office converter and otherwise show a clear “save as docx/pptx/xlsx” fallback; INF/TEX/JSON use text or syntax-highlighted code preview, while unsupported binaries (OFD/CHM/DWG) offer “open with default app” and “reveal in Explorer”
- **Code preview**: Python, JavaScript/TypeScript, Rust, Go, Java, C/C++, JSON, YAML, shell, PowerShell, SQL, HTML/CSS and other source files use extension-aware highlight.js syntax coloring, with horizontal scrolling for long lines
- **Composer conveniences**: new-task prompt templates grouped by work scenario with a hover preview, screenshot paste (`Ctrl+V`) and image drag/drop, and a “引用到对话” action when selecting assistant text
- **Conversation finder**: `Ctrl+F` opens an in-conversation finder that jumps between matching messages with previous/next controls
- **Preview actions**: copy a file path or insert an `@path` reference into the composer directly from the preview toolbar
- **Drafts & export**: unsent composer text is saved per session (with a 草稿 badge in the sidebar and restored on switch), and the session-info dialog can export the conversation as Markdown or JSONL
- **Spreadsheet preview**: `.xlsx`, `.xls`, `.xlsm`, `.ods` and `.csv` open as an Excel-style table with sheet tabs, sticky row/column headers, row/column counts and truncation notices
- File tree address bar: type an absolute path (for example `C:\`), a relative path or `~` to navigate; up button, path errors, and a directory-actions menu (refresh, reveal in Explorer, copy path, collapse all, home, workspace)
- Collapsible terminal pane: the chevron in the terminal tab folds the pane to its header and restores it without restarting the PTY
- Model picker backed by `get_available_models` / `set_model`, with a searchable provider-grouped menu, formatted model labels and a selected-row check
- **提示词增强**: the composer's ✦ action rewrites the current draft with the selected model without touching session history; each model has its own editable enhancement system prompt under **设置 → 提示词增强**, with family defaults for DeepSeek / OpenAI / Claude / Gemini / Qwen, and ↶ restores the original draft
- **模型与提供方**: visual provider manager with built-in vendor presets, API URL/key fields, `/models` discovery, automatic context/output/reasoning/vision metadata from the Pi catalog, and an advanced raw `models.json` editor
- **Memory & persona**: edit `memory.md` and `SOUL.md` under **设置 → 记忆与人格**; both are injected into the desktop system prompt for new pi sessions after restart
- **pi 配置文件**: **设置 → pi 配置文件** edits `settings.json` with common controls (default model/thinking, tools, compaction, retry, images, cache, proxy, project trust) plus raw JSON, and also edits `keybindings.json` and `mcp.json`; the MCP tab has a stdio/HTTP quick-add form and a connection test
- **斜杠命令菜单**: typing `/` in the composer lists built-in, extension, prompt-template and skill commands with descriptions; ↑/↓, Enter and Esc work without leaving the editor
- **会话信息**: the active session menu opens stats (messages, tool calls, tokens, cost, context), an indented session tree, HTML export and manual compaction with optional instructions
- **资源创建**: create new prompt templates and skills directly from 技能与工具; names, descriptions, argument hints and body are written with valid Pi frontmatter
- **Voice input**: the composer microphone uses browser `SpeechRecognition` when available, with an explanatory fallback when WebView2 cannot provide recognition
- **Built-in web tools**: the desktop ships a pi web-tools extension with `web_search` (Bing results with URLs) and `web_fetch` (readable page text), loaded automatically into pi
- **Read aloud**: assistant replies have a 朗读/停止 button using the system speech synthesis voices
- Thinking-level picker backed by `set_thinking_level`, exposed as a separate reasoning pill with a titled, checked effort menu (`关闭` through `最高`)
- Image attachments (up to 4 per prompt, sent as pi `ImageContent`)
- Steering: send a message while the agent is running to redirect it with `steer`; a separate **排队消息** control queues a `follow_up` turn, and the queue can be steered, edited or removed in place
- Jump-to-latest: when scrolled away from the bottom, a floating `↓ N 条消息 / 回到最新` pill scrolls the chat back to the newest message
- Official pi queue sync via `queue_update` (no optimistic-only queue state)
- Extension UI bridge: `select`, `confirm`, `input`, `editor`, `notify`, `setStatus`, `setWidget`, `set_editor_text`
- Settings panel showing the active launch path, installed pi packages and MCP status
- Settings → Pi Agent Extensions browses the official `pi.dev/packages` directory, searches by name and installs packages through `pi install npm:<name>`
- Abort, retry logging and live pi logs

## Requirements

- Windows 10/11 x64
- **Release installer:** no Node.js or global pi install required. The NSIS installer bundles a portable Node.js runtime and the official pi CLI; model credentials are still supplied by the user.
- **Development:** Node.js 22+ and Rust (MSVC toolchain)
- A pi model configuration at `%USERPROFILE%\.pi\agent\models.json` (BYOK)

### Bundled release runtime

The release build includes `src-tauri/resources/pi-runtime/` (portable Node.js + `@earendil-works/pi-coding-agent`). On a fresh build machine, prepare it once with:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/prepare-pi-runtime.ps1
npm run tauri build
```

The script downloads Node.js and installs the pinned pi CLI; the resulting runtime is intentionally ignored by Git. Without a bundled runtime the app still works if Node.js and a global pi CLI are installed.

## Development

```bash
npm install
npm run tauri dev
```

The Rust side resolves the launch target in this order:

1. `PI_CLI` environment variable (`.js` is run with `node`, `.cmd`/`.bat` through `cmd /C`)
2. `%APPDATA%\com.local.rpihermes\settings.json` → `piPath` (or legacy `rpiPath`)
3. `%APPDATA%\npm\node_modules\@earendil-works\pi-coding-agent\dist\cli.js`
4. `..\node_modules\@earendil-works\pi-coding-agent\dist\cli.js`
5. `pi` on `PATH`

Use the standalone release exe (or the **PI Agent** desktop shortcut) for normal launches. The debug exe targets `http://localhost:1420` and therefore only works while `npm run tauri dev` is running. The app is single-instance: launching it again focuses the existing window instead of creating a second WebView2 environment for the same app data.

## Build

```bash
npm run tauri build
```

Outputs:

- `src-tauri/target/release/pi-agent.exe`
- `src-tauri/target/release/bundle/nsis/PI Agent_0.1.0_x64-setup.exe`

## Architecture

- `src-tauri/src/main.rs` — resolves and spawns official pi in RPC mode, JSONL bridge, session dir, folder picker, file preview, artifact scan, Webhook POST and one-shot pi runs
- `src/rpc.js` — request/response bridge and command helpers
- `src/agent.js` — pi event projection into UI messages, history normalization, usage tracking, steering, messaging forwarding
- `src/store.js` — sessions, tabs, pin/archive state, attachments/draft, extension UI state, status-bar visibility
- `src/scheduler.js` — persisted cron-job scheduler for the app lifetime
- `src/messaging.js` — platform-specific Webhook payload builders
- `src/pages/` — capabilities, messaging, artifacts, scheduled-task and work-panel pages
- `src/components/` — shell, tabs, chat, composer, model picker, extension dialog, settings, right panel, queued messages, xterm terminal, browser panel and pane resizer
- `src/styles.css` — Hermes-inspired design tokens and layout

## Not implemented yet

Compared with `zergfff/PI-Desktop-fork`, these platform-level areas remain:

- PI-Desktop plugin platform: `.piplug` packages, plugin panels, floating widgets, work-panel views, themes, resident services and the plugin message bus (this app uses pi's npm extension ecosystem instead)
- Session Orchestrator / Worker Sessions: full independent worker sessions, topology view and subagent transcripts (this app uses pi's Subagent extension)
- Provider OAuth sign-in, OS keychain storage, credential pools, provider fallback and cloud model catalogs (API keys still live in Pi's local `models.json`; model/image/decision endpoints are configurable but not guided)
- Remote SSH/host sessions and remote worktrees
- Import from Claude Code / Codex / OpenCode (Pi sessions can be imported through the 项目 page)
- Provider-backed speech transcription and computer-use control (the composer uses browser `SpeechRecognition` when WebView2 exposes it; there is no local Whisper/SAPI engine)
- Full theme/font customization for the desktop shell (Pi TUI theme files remain independent)
- Browser preview parity: DevTools/console, page annotations and a detached browser window (native WebView2 child view and tabs are implemented)
- A built-in Telegram/Discord bot gateway (messaging forwards final replies to Webhooks; receiving inbound messages needs bot credentials and a gateway/listener)
- Session share/upload (`/share`), Radius/GitHub gist auth and `/bug` upload (manual HTML export is available)
- Auto-update and code signing

## Licensing
- UI is an original implementation inspired by Hermes Agent Desktop (MIT, Nous Research). No Hermes source code is bundled. Layout dimensions were matched against a local Hermes install for visual parity.
- The intro wordmark uses JetBrains Mono Bold (Apache-2.0), which is bundled with its license; no Collapse/Hermes font asset is redistributed.
- `src/assets/fonts/JetBrainsMono-*.woff2` are JetBrains Mono (Apache-2.0).
- Official pi is MIT. See its package for the full license text.
- `@narumitw/pi-goal` is installed as a user pi package on demand; it is not bundled in this repository. Its own license applies.
- Do not redistribute the Hermes name, logo, mascot or other brand assets with this project.
