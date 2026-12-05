import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { X, Save, RotateCw, Cpu, FolderOpen, Info, Puzzle, RefreshCw, Activity, Braces, Sparkles, Users, Brain, UserRound, Settings2, FileText, Search, ShieldCheck, ExternalLink } from 'lucide-react';
import { readSettings, saveSettings, info } from '../rpc';
import { useStore } from '../store';
import ProviderEditor from './ProviderEditor';
import PiConfigPanel from './PiConfigPanel';
import SystemPromptPanel from './SystemPromptPanel';
import {
  defaultPromptEnhance,
  promptEnhanceFor,
  promptEnhanceKey,
  resetPromptEnhance,
  savePromptEnhance,
} from '../promptEnhance';

const stripLongPath = (value) => {
  if (!value) return '';
  return value.startsWith('\\\\?\\') ? value.slice(4) : value;
};

const stripAnsi = (value) => (value || '').replace(/\x1b\[[0-9;]*m/g, '');

const SETTINGS_NAV = [
  {
    label: '常用',
    items: [
      { id: 'runtime', label: '运行时', subtitle: 'pi 启动路径、进程与会话目录', keywords: 'pi node cli 进程 会话 运行时', icon: Cpu },
      { id: 'models', label: '模型与提供方', subtitle: 'API 地址、Key、上下文与模型能力', keywords: 'provider api key model 模型 供应商 上下文', icon: Braces },
      { id: 'workspace', label: '工作区', subtitle: '默认工作目录与工具执行位置', keywords: 'workspace folder 目录 路径 工作区', icon: FolderOpen },
    ],
  },
  {
    label: '内容',
    items: [
      { id: 'config', label: 'pi 配置文件', subtitle: 'settings.json、keybindings.json 与 mcp.json', keywords: 'config settings keybindings mcp json 配置', icon: Settings2 },
      { id: 'prompts', label: '提示词增强', subtitle: '按模型保存输入框的 ✦ 增强规则', keywords: 'prompt enhance 提示词 增强', icon: Sparkles },
      { id: 'personal', label: '记忆与人格', subtitle: '长期记忆 memory.md 与人格 SOUL.md', keywords: 'memory soul 记忆 人格 长期', icon: Brain },
      { id: 'systemPrompt', label: '系统提示词', subtitle: '每个会话注入的系统规则', keywords: 'system prompt 系统 提示词 指令', icon: FileText },
    ],
  },
  {
    label: '能力',
    items: [
      { id: 'extensions', label: 'Pi Agent Extensions', subtitle: 'pi.dev 包目录、已安装扩展与 MCP', keywords: 'extension mcp package 扩展 插件 包 pi.dev', icon: Puzzle },
      { id: 'browser', label: '浏览器', subtitle: '广告拦截与网页预览偏好', keywords: 'browser adblock 广告 拦截 浏览器 去广告', icon: ShieldCheck },
      { id: 'agents', label: '多 Agent 协作', subtitle: '子代理、并行任务与委派', keywords: 'agent subagent 子代理 协作 并行', icon: Users },
    ],
  },
  {
    label: '系统',
    items: [
      { id: 'diagnostics', label: '运行时诊断', subtitle: '检查启动路径、版本与目录权限', keywords: 'diagnostics debug 诊断 检查 日志', icon: Activity },
      { id: 'about', label: '关于', subtitle: '版本、运行时与本地数据说明', keywords: 'about version 关于 版本', icon: Info },
    ],
  },
];

const SETTINGS_SECTIONS = SETTINGS_NAV.flatMap((group) => group.items);

const ADBLOCK_PRESETS = [
  { name: 'EasyList China', url: 'https://easylist-downloads.adblockplus.org/easylistchina.txt' },
  { name: 'EasyList', url: 'https://easylist.to/easylist/easylist.txt' },
  { name: 'AdGuard 中文', url: 'https://filters.adtidy.org/extension/ublock/filters/224.txt' },
  { name: 'AdGuard Base', url: 'https://filters.adtidy.org/extension/ublock/filters/2.txt' },
  { name: 'StevenBlack hosts', url: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts' },
  { name: 'Peter Lowe hosts', url: 'https://pgl.yoyo.org/as/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext' },
];

export default function SettingsDialog({ open, onClose, onRestart }) {
  const [settings, setSettings] = useState({});
  const [rpi, setRpi] = useState(null);
  const [saved, setSaved] = useState(false);
  const [piList, setPiList] = useState('');
  const [piListBusy, setPiListBusy] = useState(false);
  const [mcpList, setMcpList] = useState('');
  const [mcpBusy, setMcpBusy] = useState(false);
  const [catalog, setCatalog] = useState([]);
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [catalogOutput, setCatalogOutput] = useState('');
  const [catalogInstallBusy, setCatalogInstallBusy] = useState('');
  const installedCatalogNames = useMemo(() => {
    const names = new Set();
    for (const match of String(piList || '').matchAll(/npm:([^\s]+)/g)) names.add(match[1]);
    return names;
  }, [piList]);
  const [adblock, setAdblock] = useState({ manual: '', lists: [], blockCount: 0, allowCount: 0, cachedLists: 0, updatedAt: 0 });
  const [adblockBusy, setAdblockBusy] = useState(false);
  const [adblockMsg, setAdblockMsg] = useState('');
  const [adblockUrl, setAdblockUrl] = useState('');
  const [adblockResults, setAdblockResults] = useState([]);
  const [diag, setDiag] = useState('');
  const [diagBusy, setDiagBusy] = useState(false);
  const [modelConfigText, setModelConfigText] = useState('');
  const [modelConfigPath, setModelConfigPath] = useState('');
  const [modelConfigMsg, setModelConfigMsg] = useState('');
  const [modelConfigBusy, setModelConfigBusy] = useState(false);
  const [enhanceKey, setEnhanceKey] = useState('');
  const [enhanceText, setEnhanceText] = useState('');
  const [enhanceMsg, setEnhanceMsg] = useState('');
  const [personal, setPersonal] = useState({ memory: '', soul: '' });
  const [personalDir, setPersonalDir] = useState('');
  const [personalMsg, setPersonalMsg] = useState('');
  const workspace = useStore((s) => s.workspace);
  const setWorkspace = useStore((s) => s.setWorkspace);
  const setView = useStore((s) => s.setView);
  const browserAdblock = useStore((s) => s.browserAdblock);
  const setBrowserAdblock = useStore((s) => s.setBrowserAdblock);
  const models = useStore((s) => s.models);
  const currentModel = useStore((s) => s.model);
  const enhanceModels = models.length ? models : (currentModel ? [currentModel] : []);
  const enhanceModel = enhanceModels.find((m) => promptEnhanceKey(m) === enhanceKey) || currentModel || enhanceModels[0];
  const [workspaceInput, setWorkspaceInput] = useState(workspace || '');
  const [activeSection, setActiveSection] = useState('runtime');
  const [navQuery, setNavQuery] = useState('');
  const searchRef = useRef(null);

  const filteredNav = useMemo(() => {
    const query = navQuery.trim().toLowerCase();
    if (!query) return SETTINGS_NAV;
    return SETTINGS_NAV
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => (
          `${item.label} ${item.subtitle} ${item.keywords}`.toLowerCase().includes(query)
        )),
      }))
      .filter((group) => group.items.length);
  }, [navQuery]);

  const activeMeta = SETTINGS_SECTIONS.find((item) => item.id === activeSection) || SETTINGS_SECTIONS[0];
  const ActiveIcon = activeMeta.icon;

  useEffect(() => {
    if (!open) return;
    readSettings().then((v) => setSettings(v || {})).catch(() => {});
    info().then(setRpi).catch(() => {});
    invoke('read_models_config').then((config) => {
      setModelConfigText(config?.text || '');
      setModelConfigPath(config?.path || '');
    }).catch(() => {});
    invoke('read_personal_context').then((context) => {
      setPersonal({ memory: context?.memory || '', soul: context?.soul || '' });
      setPersonalDir(context?.dir || '');
    }).catch(() => {});
    setWorkspaceInput(workspace || '');
    setActiveSection('runtime');
    setNavQuery('');
    setSaved(false);
    setPiList('');
    setMcpList('');
    setDiag('');
    setModelConfigMsg('');
    setEnhanceMsg('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => searchRef.current?.focus(), 60);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open || !enhanceModels.length) return;
    const preferred = currentModel && enhanceModels.some((m) => promptEnhanceKey(m) === promptEnhanceKey(currentModel))
      ? currentModel
      : enhanceModels[0];
    setEnhanceKey(promptEnhanceKey(preferred));
    setEnhanceText(promptEnhanceFor(preferred));
  }, [open, models.length, currentModel?.provider, currentModel?.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || activeSection !== 'extensions' || catalog.length) return;
    loadCatalog('');
    loadPiList();
  }, [open, activeSection]);

  useEffect(() => {
    if (!open || activeSection !== 'browser') return;
    let cancelled = false;
    setAdblockMsg('');
    invoke('adblock_state')
      .then((state) => { if (!cancelled) setAdblock(state || {}); })
      .catch((err) => { if (!cancelled) setAdblockMsg(String(err?.message || err)); });
    return () => { cancelled = true; };
  }, [open, activeSection]);

  if (!open) return null;

  const save = async () => {
    await saveSettings({ ...settings, workspace: workspaceInput });
    setWorkspace(workspaceInput);
    setSaved(true);
    setTimeout(() => setSaved(false), 1600);
  };

  const browseWorkspace = async () => {
    try {
      const picked = await invoke('pick_folder');
      if (picked) setWorkspaceInput(picked);
    } catch (err) {
      useStore.getState().addLog({ stream: 'ui', line: `选择目录失败：${err?.message || err}` });
    }
  };

  const loadPiList = async () => {
    setPiListBusy(true);
    try {
      const out = await invoke('pi_cli', { args: ['list'] });
      setPiList(stripAnsi(out?.stdout || out?.stderr || '（无输出）').trim() || '（无已安装扩展）');
    } catch (err) {
      setPiList(String(err));
    } finally {
      setPiListBusy(false);
    }
  };

  const loadMcpList = async () => {
    setMcpBusy(true);
    try {
      const out = await invoke('pi_cli', { args: ['mcp', 'list', '--json'] });
      setMcpList(stripAnsi(out?.stdout || out?.stderr || '（无输出）').trim() || '（无 MCP 服务器）');
    } catch (err) {
      setMcpList(String(err));
    } finally {
      setMcpBusy(false);
    }
  };

  const loadCatalog = async (query = catalogQuery) => {
    setCatalogBusy(true);
    setCatalogError('');
    try {
      const list = await invoke('pi_packages', { query: query?.trim() || null });
      setCatalog(Array.isArray(list) ? list : []);
    } catch (err) {
      setCatalogError(String(err?.message || err));
    } finally {
      setCatalogBusy(false);
    }
  };

  const installCatalogPackage = async (name) => {
    if (!name || catalogInstallBusy) return;
    setCatalogInstallBusy(name);
    setCatalogOutput('');
    try {
      const out = await invoke('pi_cli', { args: ['install', `npm:${name}`] });
      if (!out?.ok) throw new Error(stripAnsi(out?.stderr || out?.stdout || '安装失败'));
      setCatalogOutput(stripAnsi(out?.stdout || out?.stderr || '安装完成').trim());
      await loadPiList();
    } catch (err) {
      setCatalogOutput(String(err?.message || err));
    } finally {
      setCatalogInstallBusy('');
    }
  };

  const removeCatalogPackage = async (name) => {
    if (!name || catalogInstallBusy) return;
    setCatalogInstallBusy(name);
    setCatalogOutput('');
    try {
      const out = await invoke('pi_cli', { args: ['remove', `npm:${name}`] });
      if (!out?.ok) throw new Error(stripAnsi(out?.stderr || out?.stdout || '移除失败'));
      setCatalogOutput(stripAnsi(out?.stdout || out?.stderr || '已移除').trim());
      await loadPiList();
    } catch (err) {
      setCatalogOutput(String(err?.message || err));
    } finally {
      setCatalogInstallBusy('');
    }
  };

  const setAdblockField = (patch) => {
    setAdblock((prev) => ({ ...prev, ...patch }));
    setAdblockMsg('');
  };

  const addAdblockList = (value = adblockUrl) => {
    const url = String(value || '').trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) {
      setAdblockMsg('列表地址必须是 http:// 或 https:// 开头');
      return;
    }
    setAdblock((prev) => ({
      ...prev,
      lists: (prev.lists || []).includes(url) ? (prev.lists || []) : [...(prev.lists || []), url],
    }));
    setAdblockUrl('');
    setAdblockMsg('');
  };

  const removeAdblockList = (url) => {
    setAdblock((prev) => ({ ...prev, lists: (prev.lists || []).filter((item) => item !== url) }));
    setAdblockMsg('');
  };

  const saveAdblockRules = async (quiet = false) => {
    setAdblockBusy(true);
    setAdblockMsg('');
    try {
      const state = await invoke('save_adblock_settings', {
        manual: adblock.manual || '',
        lists: adblock.lists || [],
      });
      setAdblock(state || {});
      if (!quiet) setAdblockMsg('规则已保存并生效');
      return state;
    } catch (err) {
      setAdblockMsg(String(err?.message || err));
      return null;
    } finally {
      setAdblockBusy(false);
    }
  };

  const refreshAdblock = async () => {
    setAdblockBusy(true);
    setAdblockMsg('');
    setAdblockResults([]);
    try {
      await invoke('save_adblock_settings', {
        manual: adblock.manual || '',
        lists: adblock.lists || [],
      });
      const result = await invoke('adblock_refresh');
      setAdblock(result?.state || {});
      setAdblockResults(Array.isArray(result?.results) ? result.results : []);
      const ok = (result?.results || []).filter((item) => item.ok).length;
      setAdblockMsg(ok ? `在线规则已更新：${ok} 个列表` : '没有成功更新的列表');
    } catch (err) {
      setAdblockMsg(String(err?.message || err));
    } finally {
      setAdblockBusy(false);
    }
  };

  const runDiagnostics = async () => {
    setDiagBusy(true);
    const lines = [];
    try {
      const live = await info();
      const currentSettings = await invoke('read_settings');
      const home = await invoke('home_dir');
      lines.push(`运行引擎: ${live?.engine || 'pi'}`);
      lines.push(`进程: ${live?.pid ? `PID ${live.pid}` : '未运行'}`);
      lines.push(`启动路径: ${stripLongPath(live?.bin) || '—'}`);
      lines.push(`工作区: ${live?.workspace || '继承启动目录'}`);
      lines.push(`会话目录: ${live?.sessionDir || '—'}`);
      lines.push(`启动配置: ${stripLongPath(currentSettings?.piPath) || '自动查找'}`);
      lines.push(`模型配置: ${home}\\.pi\\agent\\models.json`);
      try {
        const out = await invoke('pi_cli', { args: ['--version'] });
        lines.push(`pi 版本: ${stripAnsi(out?.stdout || out?.stderr || '').trim() || '未返回版本'}`);
      } catch (err) {
        lines.push(`pi 版本: 检查失败（${err?.message || err}）`);
      }
      const workspacePath = live?.workspace;
      if (workspacePath) {
        try {
          await invoke('list_dir', { path: workspacePath });
          lines.push('工作区可读: 是');
        } catch {
          lines.push('工作区可读: 否');
        }
      }
    } catch (err) {
      lines.push(`诊断失败: ${err?.message || err}`);
    }
    setDiag(lines.join('\n'));
    setDiagBusy(false);
  };

  const openPiDir = async (sub) => {
    try {
      const user = await invoke('home_dir');
      const path = sub ? `${user}\\.pi\\agent\\${sub}` : `${user}\\.pi\\agent`;
      await invoke('open_path', { path });
    } catch (err) {
      useStore.getState().addLog({ stream: 'ui', line: `打开目录失败：${err?.message || err}` });
    }
  };

  const modelConfigSummary = (() => {
    try {
      const data = JSON.parse(modelConfigText || '{}');
      const providers = Object.values(data.providers || {});
      const count = providers.reduce((total, provider) => total + (Array.isArray(provider?.models) ? provider.models.length : 0), 0);
      return `${providers.length} 个 Provider · ${count} 个模型`;
    } catch {
      return 'JSON 尚未解析';
    }
  })();

  const saveModelConfig = async (restart = false) => {
    setModelConfigBusy(true);
    setModelConfigMsg('');
    try {
      await invoke('save_models_config', { text: modelConfigText });
      const config = await invoke('read_models_config');
      setModelConfigPath(config?.path || modelConfigPath);
      setModelConfigMsg(restart ? '已保存，正在重启 pi…' : '已保存；重启 pi 后生效。');
      if (restart) onRestart();
    } catch (err) {
      setModelConfigMsg(String(err?.message || err));
    } finally {
      setModelConfigBusy(false);
    }
  };

  const reloadModelConfig = async () => {
    try {
      const config = await invoke('read_models_config');
      setModelConfigText(config?.text || '');
      setModelConfigPath(config?.path || '');
      setModelConfigMsg('已重新读取 models.json');
    } catch (err) {
      setModelConfigMsg(String(err?.message || err));
    }
  };

  const formatModelConfig = () => {
    try {
      setModelConfigText(JSON.stringify(JSON.parse(modelConfigText || '{}'), null, 2));
      setModelConfigMsg('已格式化');
    } catch (err) {
      setModelConfigMsg(`JSON 语法错误：${err?.message || err}`);
    }
  };

  const chooseEnhanceModel = (key) => {
    const selected = enhanceModels.find((m) => promptEnhanceKey(m) === key);
    if (!selected) return;
    setEnhanceKey(key);
    setEnhanceText(promptEnhanceFor(selected));
    setEnhanceMsg('');
  };

  const saveEnhancePrompt = () => {
    if (!enhanceModel) return;
    savePromptEnhance(enhanceModel, enhanceText);
    setEnhanceText(promptEnhanceFor(enhanceModel));
    setEnhanceMsg('已保存；下次点击输入框的 ✦ 图标立即使用。');
  };

  const resetEnhancePrompt = () => {
    if (!enhanceModel) return;
    resetPromptEnhance(enhanceModel);
    setEnhanceText(defaultPromptEnhance(enhanceModel));
    setEnhanceMsg('已恢复该模型的默认增强提示词。');
  };

  const savePersonal = async (kind) => {
    try {
      await invoke('save_personal_context', { kind, content: personal[kind] || '' });
      setPersonalMsg(kind === 'memory' ? '长期记忆已保存；重启 pi 后进入新会话生效。' : '人格已保存；重启 pi 后进入新会话生效。');
    } catch (err) {
      setPersonalMsg(String(err?.message || err));
    }
  };

  return (
    <div className="modal-mask" onMouseDown={onClose}>
      <div className="settings-modal settings-shell" onMouseDown={(e) => e.stopPropagation()}>
        <aside className="settings-nav">
          <div className="settings-nav-top">
            <div className="settings-search-wrap">
              <Search size={14} />
              <input
                ref={searchRef}
                className="settings-search"
                value={navQuery}
                onChange={(e) => setNavQuery(e.target.value)}
                placeholder="搜索设置…"
                spellCheck={false}
                aria-label="搜索设置"
              />
            </div>
          </div>
          <div className="settings-nav-scroll">
            {filteredNav.length ? filteredNav.map((group) => (
              <div className="settings-nav-group" key={group.label}>
                <div className="settings-nav-group-label">{group.label}</div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      className={`settings-nav-item ${activeSection === item.id ? 'active' : ''}`}
                      onClick={() => setActiveSection(item.id)}
                    >
                      <span className="settings-nav-icon"><Icon size={14} /></span>
                      <span className="settings-nav-label">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )) : <div className="settings-nav-empty">没有匹配的设置</div>}
          </div>
        </aside>

        <div className="settings-main">
          <header className="settings-page-header">
            <span className="settings-page-icon"><ActiveIcon size={18} /></span>
            <div className="settings-page-heading">
              <h1 className="settings-section-title">{activeMeta.label}</h1>
              <p className="settings-page-subtitle">{activeMeta.subtitle}</p>
            </div>
            <button className="icon-btn settings-close" onClick={onClose} title="关闭设置"><X size={16} /></button>
          </header>

          <div className="settings-content" data-active={activeSection}>
            <div className="settings-body">
          <section className="settings-section" data-section="runtime">
            <h3><Cpu size={14} /> 运行时</h3>
            <label className="field">
              <span>pi 启动路径</span>
              <input
                value={stripLongPath(settings.piPath || '')}
                onChange={(e) => setSettings({ ...settings, piPath: e.target.value })}
                placeholder={stripLongPath(rpi?.bin) || '留空自动查找官方 pi 的 dist/cli.js'}
                spellCheck={false}
              />
            </label>
            <div className="settings-hint">
              安装包会优先使用内置运行时；留空时依次查找：<code>PI_CLI</code>、此设置、内置 <code>pi-runtime</code>、<code>%APPDATA%\\npm\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\cli.js</code>、<code>pi</code>。
              支持 <code>.js</code>（自动用 node 启动）、<code>.cmd</code> 和可执行文件。
            </div>
            <div className="settings-row">
              <span>当前进程</span>
              <code>{rpi?.pid ? `PID ${rpi.pid}` : '未运行'}</code>
            </div>
            <div className="settings-row">
              <span>实际启动</span>
              <code className="wrap">{rpi?.bin || '—'}</code>
            </div>
            <div className="settings-row">
              <span>会话目录</span>
              <code className="wrap">{rpi?.sessionDir || '—'}</code>
            </div>
            <button
              className="btn secondary"
              onClick={async () => {
                await save();
                onRestart();
              }}
            >
              <RotateCw size={14} /> 保存并重启 pi
            </button>
          </section>

          <section className="settings-section" data-section="config">
            <h3><Settings2 size={14} /> pi 配置文件</h3>
            <div className="settings-hint">
              直接编辑官方 pi 的 <code>settings.json</code>、<code>keybindings.json</code> 和 <code>mcp.json</code>。上方是常用设置，原始 JSON 仍可修改全部字段。
            </div>
            <PiConfigPanel onRestart={onRestart} />
          </section>

          <section className="settings-section" data-section="models">
            <h3><Braces size={14} /> 模型与提供方</h3>
            <div className="settings-hint">
              选择内置供应商，填入 API 地址和 Key，点击「检测并获取模型」；模型能力与上下文会自动填入。保存后重启 pi，即可在主会话切换模型。
            </div>
            <ProviderEditor
              configText={modelConfigText}
              onChangeText={setModelConfigText}
              onRestart={onRestart}
            />
            <details className="settings-advanced">
              <summary>高级：直接编辑 models.json</summary>
              <div className="settings-row">
                <span>配置文件</span>
                <code className="wrap">{modelConfigPath || '读取中…'}</code>
              </div>
              <div className="settings-row">
                <span>当前配置</span>
                <code>{modelConfigSummary}</code>
              </div>
              <div className="settings-actions">
                <button className="btn primary" onClick={() => saveModelConfig(false)} disabled={modelConfigBusy}>
                  <Save size={13} /> 保存配置
                </button>
                <button className="btn secondary" onClick={() => saveModelConfig(true)} disabled={modelConfigBusy}>
                  <RotateCw size={13} /> 保存并重启 pi
                </button>
                <button className="btn ghost" onClick={reloadModelConfig} disabled={modelConfigBusy}>
                  <RefreshCw size={13} /> 重新读取
                </button>
                <button className="btn ghost" onClick={formatModelConfig}>格式化</button>
                <button className="btn ghost" onClick={() => modelConfigPath && invoke('open_path', { path: modelConfigPath }).catch(() => {})} disabled={!modelConfigPath}>
                  打开配置文件
                </button>
              </div>
              {modelConfigMsg ? <div className="settings-msg">{modelConfigMsg}</div> : null}
              <textarea
                className="settings-json"
                value={modelConfigText}
                onChange={(e) => setModelConfigText(e.target.value)}
                spellCheck={false}
                placeholder={'{\n  "providers": {\n    "my-provider": {\n      "baseUrl": "https://api.example.com/v1",\n      "api": "openai-completions",\n      "apiKey": "…",\n      "models": []\n    }\n  }\n}'}
              />
              <div className="settings-hint">
                Provider 需要 <code>baseUrl</code>、<code>api</code>、<code>apiKey</code> 和 <code>models[]</code>；模型至少填写 <code>id</code>、<code>name</code>、<code>contextWindow</code>、<code>maxTokens</code>，推理模型加 <code>reasoning: true</code>。密钥只保存在本机该文件。
              </div>
            </details>
          </section>

          <section className="settings-section" data-section="prompts">
            <h3><Sparkles size={14} /> 提示词增强</h3>
            <div className="settings-hint">
              输入框工具栏的 ✦ 图标会用当前模型重写草稿，不改会话记录，也不会自动发送。每个模型可以保存一套独立的增强提示词；默认规则按模型家族自动选择。
            </div>
            {enhanceModels.length ? (
              <>
                <div className="settings-row">
                  <span>模型</span>
                  <select className="settings-select" value={enhanceKey} onChange={(e) => chooseEnhanceModel(e.target.value)}>
                    {enhanceModels.map((m) => (
                      <option key={promptEnhanceKey(m)} value={promptEnhanceKey(m)}>
                        {m.name || m.id} · {m.provider || 'provider'}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  className="settings-json settings-prompt"
                  value={enhanceText}
                  onChange={(e) => setEnhanceText(e.target.value)}
                  spellCheck={false}
                  placeholder="该模型的增强系统提示词…"
                />
                <div className="settings-actions">
                  <button className="btn primary" onClick={saveEnhancePrompt}>
                    <Save size={13} /> 保存此模型提示词
                  </button>
                  <button className="btn ghost" onClick={resetEnhancePrompt}>恢复默认</button>
                </div>
                {enhanceMsg ? <div className="settings-msg">{enhanceMsg}</div> : null}
              </>
            ) : (
              <div className="settings-hint">pi 连接后会自动读取模型列表。</div>
            )}
          </section>

          <section className="settings-section" data-section="personal">
            <h3><Brain size={14} /> 记忆与人格</h3>
            <div className="settings-hint">
              长期记忆和人格会随桌面系统的系统提示词一起注入每个新会话。记忆写事实和偏好；人格写身份、语气和边界。修改后重启 pi 生效。
            </div>
            <div className="settings-row">
              <span>目录</span>
              <code className="wrap">{personalDir || '读取中…'}</code>
              <button className="btn ghost" onClick={() => personalDir && invoke('open_path', { path: personalDir }).catch(() => {})}>打开</button>
            </div>
            <label className="settings-field">
              <span>长期记忆 memory.md</span>
              <textarea
                className="settings-json settings-memory"
                value={personal.memory}
                onChange={(e) => setPersonal((prev) => ({ ...prev, memory: e.target.value }))}
                placeholder="例如：用户偏好简体中文；项目位于 C:\...；不要自动提交 Git。"
                spellCheck={false}
              />
            </label>
            <div className="settings-actions">
              <button className="btn primary" onClick={() => savePersonal('memory')}><Save size={13} /> 保存记忆</button>
            </div>
            <label className="settings-field">
              <span>人格 SOUL.md</span>
              <textarea
                className="settings-json settings-memory"
                value={personal.soul}
                onChange={(e) => setPersonal((prev) => ({ ...prev, soul: e.target.value }))}
                placeholder="例如：你是一个直接、严谨的工程助手；先验证再下结论。"
                spellCheck={false}
              />
            </label>
            <div className="settings-actions">
              <button className="btn primary" onClick={() => savePersonal('soul')}><UserRound size={13} /> 保存人格</button>
            </div>
            {personalMsg ? <div className="settings-msg">{personalMsg}</div> : null}
          </section>

          <section className="settings-section" data-section="systemPrompt">
            <h3><FileText size={14} /> 系统提示词</h3>
            <SystemPromptPanel onRestart={onRestart} />
          </section>

          <section className="settings-section" data-section="workspace">
            <h3><FolderOpen size={14} /> 工作区</h3>
            <label className="field">
              <span>默认工作区路径</span>
              <div className="field-row">
                <input
                  value={workspaceInput}
                  onChange={(e) => setWorkspaceInput(e.target.value)}
                  placeholder="例如 C:\\Users\\ASUS\\projects\\demo（留空则继承启动目录）"
                  spellCheck={false}
                />
                <button className="btn secondary" onClick={browseWorkspace}>浏览…</button>
              </div>
            </label>
            <div className="settings-hint">修改后点“保存并重启 pi”生效；工具会在这个目录里执行。</div>
            <div className="settings-row">
              <span>当前工作区</span>
              <code className="wrap">{rpi?.workspace || '继承启动目录'}</code>
            </div>
          </section>

          <section className="settings-section" data-section="extensions">
            <h3><Puzzle size={14} /> Pi Agent Extensions</h3>
            <div className="settings-hint">
              官方 pi 会加载 <code>~/.pi/agent/extensions</code>、项目 <code>.pi/extensions</code> 和 <code>mcp.json</code>。
              扩展的安装/管理也可以直接运行 <code>pi install</code> 或 <code>pi mcp add</code>。
            </div>

            <div className="settings-catalog">
              <div className="settings-catalog-head">
                <div>
                  <strong>Pi Agent Extensions</strong>
                  <p>来自 <code>pi.dev/packages</code> 的官方目录，安装后由 pi 自动加载。</p>
                </div>
                <button
                  className="btn ghost"
                  onClick={() => useStore.getState().openInBrowser('https://pi.dev/packages')}
                >
                  <ExternalLink size={12} /> 打开目录
                </button>
              </div>
              <div className="settings-catalog-search">
                <input
                  value={catalogQuery}
                  onChange={(e) => setCatalogQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') loadCatalog(catalogQuery); }}
                  placeholder="搜索 pi.dev 包，例如 subagents、mcp、workflow…"
                  spellCheck={false}
                />
                <button className="btn primary" onClick={() => loadCatalog(catalogQuery)} disabled={catalogBusy}>
                  {catalogBusy ? '读取中…' : '搜索'}
                </button>
              </div>
              {catalogError ? <div className="settings-msg">{catalogError}</div> : null}
              <div className="settings-catalog-list">
                {catalog.slice(0, 30).map((pkg) => {
                  const installed = installedCatalogNames.has(pkg.name);
                  return (
                    <div className="settings-catalog-row" key={pkg.name}>
                      <div className="settings-catalog-main">
                        <div className="settings-catalog-name">
                          {pkg.name}
                          {pkg.types ? <span className="pill">{pkg.types}</span> : null}
                          {installed ? <span className="pill">已安装</span> : null}
                        </div>
                        <p>{pkg.description || '无描述'}</p>
                        <small>{pkg.author || '未知作者'} · {Number(pkg.downloads || 0).toLocaleString()} 次/月</small>
                      </div>
                      <button
                        className={`btn ${installed ? 'ghost' : 'secondary'}`}
                        disabled={catalogInstallBusy === pkg.name}
                        onClick={() => (installed ? removeCatalogPackage(pkg.name) : installCatalogPackage(pkg.name))}
                      >
                        {catalogInstallBusy === pkg.name
                          ? (installed ? '移除中…' : '安装中…')
                          : installed ? '卸载' : '安装'}
                      </button>
                    </div>
                  );
                })}
                {!catalog.length && !catalogBusy ? <div className="settings-hint">没有匹配的包。</div> : null}
              </div>
              {catalogOutput ? <pre className="settings-pre">{catalogOutput}</pre> : null}
            </div>

            <div className="settings-actions">
              <button className="btn secondary" onClick={loadPiList} disabled={piListBusy}>
                <RefreshCw size={13} className={piListBusy ? 'spin' : ''} /> 刷新扩展
              </button>
              <button className="btn secondary" onClick={loadMcpList} disabled={mcpBusy}>
                <RefreshCw size={13} className={mcpBusy ? 'spin' : ''} /> 刷新 MCP
              </button>
              <button className="btn ghost" onClick={() => openPiDir('extensions')}>打开扩展目录</button>
              <button className="btn ghost" onClick={() => openPiDir('')}>打开 pi 配置目录</button>
            </div>
            {piList ? <pre className="settings-pre">{piList}</pre> : null}
            {mcpList ? <pre className="settings-pre">{mcpList}</pre> : null}
          </section>

          <section className="settings-section" data-section="browser">
            <h3><ShieldCheck size={14} /> 浏览器</h3>
            <div className="settings-toggle-row">
              <div>
                <strong>拦截网页广告</strong>
                <p>拦截广告、统计和追踪请求。开启后资源请求会经过筛选器，较重的页面可能稍慢；默认关闭。</p>
              </div>
              <input
                type="checkbox"
                className="settings-checkbox"
                checked={Boolean(browserAdblock)}
                onChange={(e) => setBrowserAdblock(e.target.checked)}
              />
            </div>

            <div className="settings-field">
              <div className="settings-field-head">
                <label>手动规则 / 域名</label>
                <span>一行一条，支持域名、hosts 和常见 ABP 语法</span>
              </div>
              <textarea
                className="settings-textarea settings-adblock-editor"
                rows={6}
                value={adblock.manual || ''}
                onChange={(e) => setAdblockField({ manual: e.target.value })}
                placeholder={'example.com\n||ads.example.com^\n0.0.0.0 tracker.example.com\n@@||cdn.example.com^'}
                spellCheck={false}
              />
            </div>

            <div className="settings-field">
              <div className="settings-field-head">
                <label>在线规则列表</label>
                <span>支持 EasyList、AdGuard、hosts 等常见格式</span>
              </div>
              <div className="settings-url-row">
                <input
                  value={adblockUrl}
                  onChange={(e) => setAdblockUrl(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') addAdblockList(); }}
                  placeholder="https://easylist.to/easylist/easylist.txt"
                  spellCheck={false}
                />
                <button className="btn secondary" onClick={() => addAdblockList()}>添加</button>
              </div>
              <div className="settings-presets">
                {ADBLOCK_PRESETS.map((preset) => {
                  const active = (adblock.lists || []).includes(preset.url);
                  return (
                    <button
                      key={preset.name}
                      className={`settings-preset ${active ? 'active' : ''}`}
                      onClick={() => addAdblockList(preset.url)}
                      title={preset.url}
                    >
                      {active ? '✓ ' : '+ '}{preset.name}
                    </button>
                  );
                })}
              </div>
              {(adblock.lists || []).length ? (
                <div className="settings-list-chips">
                  {(adblock.lists || []).map((url) => (
                    <span className="settings-list-chip" key={url} title={url}>
                      <span>{url.replace(/^https?:\/\//, '').slice(0, 54)}</span>
                      <button title="移除列表" onClick={() => removeAdblockList(url)}><X size={11} /></button>
                    </span>
                  ))}
                </div>
              ) : (
                <div className="settings-hint">还没有在线列表。可以从上面的预设开始，规则会下载到本地缓存。</div>
              )}
            </div>

            <div className="settings-actions settings-adblock-actions">
              <button className="btn primary" onClick={() => saveAdblockRules()} disabled={adblockBusy}>
                <Save size={13} /> {adblockBusy ? '处理中…' : '保存规则'}
              </button>
              <button className="btn secondary" onClick={refreshAdblock} disabled={adblockBusy}>
                <RefreshCw size={13} className={adblockBusy ? 'spin' : ''} /> 更新在线列表
              </button>
              <span className="settings-adblock-stats">
                {adblock.blockCount || 0} 条拦截 · {adblock.allowCount || 0} 条例外 · {adblock.cachedLists || 0}/{ (adblock.lists || []).length } 个列表已缓存
                {adblock.updatedAt ? ` · ${new Date(adblock.updatedAt * 1000).toLocaleString()}` : ''}
              </span>
            </div>
            {adblockResults.length ? (
              <div className="settings-adblock-results">
                {adblockResults.map((item, index) => (
                  <div key={`${item.url}-${index}`} className={item.ok ? 'ok' : 'bad'}>
                    {item.ok ? `✓ ${item.url} · ${Math.round(Number(item.bytes || 0) / 1024)} KB` : `✕ ${item.url} · ${item.error}`}
                  </div>
                ))}
              </div>
            ) : null}
            {adblockMsg ? <div className="settings-msg">{adblockMsg}</div> : null}
            <div className="settings-hint">
              内置一组常见广告/追踪域名作为基础规则；手动规则和在线列表会叠加。
              规则只在本机解析和缓存，不上传浏览记录。旧版 <code>%APPDATA%\com.local.rpihermes\adblock.txt</code> 仍然兼容；
              正则过滤器和纯页面元素隐藏规则会被跳过，只应用域名、hosts 和路径规则。
            </div>
          </section>

          <section className="settings-section" data-section="agents">
            <h3><Users size={14} /> 多 Agent 协作</h3>
            <div className="settings-hint">
              官方 pi 的 <code>subagent</code> 扩展已随应用启动加载，支持并行子任务和链式委派。可在「技能与工具 → 子代理」查看，代理定义放在 <code>~/.pi/agent/agents/*.md</code>。
            </div>
            <div className="settings-row">
              <span>内置扩展</span>
              <code>subagent · plan-mode</code>
            </div>
            <div className="settings-actions">
              <button className="btn secondary" onClick={() => openPiDir('agents')}>打开子代理目录</button>
              <button className="btn ghost" onClick={() => { onClose(); setView('capabilities'); }}>查看子代理</button>
            </div>
          </section>

          <section className="settings-section" data-section="diagnostics">
            <h3><Activity size={14} /> 运行时诊断</h3>
            <div className="settings-actions">
              <button className="btn secondary" onClick={runDiagnostics} disabled={diagBusy}>
                <RefreshCw size={13} className={diagBusy ? 'spin' : ''} /> {diagBusy ? '检查中…' : '运行诊断'}
              </button>
            </div>
            {diag ? <pre className="settings-pre">{diag}</pre> : <div className="settings-hint">检查 pi 启动路径、版本、工作区可读性、会话目录和模型配置位置。</div>}
          </section>

          <section className="settings-section" data-section="about">
            <h3><Info size={14} /> 关于</h3>
            <div className="about-box">
              <div><strong>PI AGENT</strong> 0.1.0 — 本地原型</div>
              <p>后端为官方 pi（Node，MIT）；UI 参考 Hermes Agent Desktop，未包含其品牌资源。</p>
              <p>本原型只做本机运行与 BYOK，不包含账户、订阅或云端同步。</p>
            </div>
          </section>
            </div>
          </div>

          <div className="settings-foot">
            <span className="saved-hint">{saved ? '已保存' : ''}</span>
            <button className="btn ghost" onClick={onClose}>取消</button>
            <button className="btn primary" onClick={save}><Save size={14} /> 保存</button>
          </div>
        </div>
      </div>
    </div>
  );
}
