import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { BookOpen, Boxes, Command, Download, ExternalLink, PlugZap, Plus, RefreshCw, Save, Terminal, Trash2, Users, Wrench, X } from 'lucide-react';
import { request } from '../rpc';
import { useStore } from '../store';
import PageShell from './PageShell';

const BUILTIN_TOOLS = [
  { name: 'read', desc: '读取文件内容' },
  { name: 'bash', desc: '执行 bash 命令' },
  { name: 'edit', desc: '精确文本替换编辑' },
  { name: 'write', desc: '创建或覆盖文件' },
  { name: 'web_search', desc: '联网搜索并返回带 URL 的结果（内置扩展）' },
  { name: 'web_fetch', desc: '抓取网页并提取可读正文（内置扩展）' },
];

export default function CapabilitiesPage() {
  const [tab, setTab] = useState('skills');
  const [query, setQuery] = useState('');
  const [commands, setCommands] = useState([]);
  const [packages, setPackages] = useState('');
  const [mcp, setMcp] = useState('');
  const [agents, setAgents] = useState([]);
  const [pkgSource, setPkgSource] = useState('');
  const [pkgBusy, setPkgBusy] = useState(false);
  const [pkgOut, setPkgOut] = useState('');
  const [marketQuery, setMarketQuery] = useState('pi extension');
  const [marketResults, setMarketResults] = useState([]);
  const [marketBusy, setMarketBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creator, setCreator] = useState(null);
  const [creatorForm, setCreatorForm] = useState({ name: '', description: '', argumentHint: '', content: '' });
  const [creatorMsg, setCreatorMsg] = useState('');
  const [creatorBusy, setCreatorBusy] = useState(false);
  const messages = useStore((s) => s.messages);
  const connected = useStore((s) => s.connected);
  const setView = useStore((s) => s.setView);
  const setDraft = useStore((s) => s.setDraft);

  const recentTools = useMemo(() => {
    const names = new Set();
    for (const msg of messages) {
      for (const block of msg.blocks || []) {
        if (block.type === 'tool' && block.name) names.add(block.name);
      }
    }
    return [...names];
  }, [messages]);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await request('get_commands', {}, 15000);
      setCommands(data?.commands || []);
    } catch (err) {
      setError(err.message || String(err));
    }
    try {
      const out = await invoke('pi_cli', { args: ['list'] });
      setPackages((out?.stdout || out?.stderr || '').replace(/\x1b\[[0-9;]*m/g, '').trim());
    } catch (err) {
      setPackages(String(err));
    }
    try {
      const home = await invoke('home_dir');
      const files = await invoke('list_artifacts', { root: `${home}\\.pi\\agent\\agents`, limit: 50 });
      const parsed = [];
      for (const file of files) {
        if (!file.name?.endsWith('.md')) continue;
        try {
          const text = await invoke('read_text_file', { path: file.path, maxBytes: 20000 });
          const meta = {};
          const match = text.match(/^---\s*([\s\S]*?)\s*---/);
          if (match) {
            for (const line of match[1].split(/\r?\n/)) {
              const i = line.indexOf(':');
              if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
            }
          }
          parsed.push({
            name: meta.name || file.name.replace(/\.md$/, ''),
            description: meta.description || '无描述',
            tools: meta.tools || '继承默认工具',
            model: meta.model || '继承当前模型',
            path: file.path,
          });
        } catch {
          // skip unreadable agent
        }
      }
      setAgents(parsed);
    } catch {
      setAgents([]);
    }
    try {
      const out = await invoke('pi_cli', { args: ['mcp', 'list', '--json'] });
      const raw = (out?.stdout || out?.stderr || '').replace(/\x1b\[[0-9;]*m/g, '').trim();
      setMcp(raw);
    } catch (err) {
      setMcp(String(err));
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, [connected]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return commands.filter((c) => {
      if (!q) return true;
      return `${c.name} ${c.description || ''} ${c.source}`.toLowerCase().includes(q);
    });
  }, [commands, query]);

  const skills = filtered.filter((c) => c.source === 'skill');
  const prompts = filtered.filter((c) => c.source === 'prompt');
  const extensionCommands = filtered.filter((c) => c.source === 'extension');
  const tools = [
    ...BUILTIN_TOOLS.map((t) => ({ ...t, source: '内置' })),
    ...recentTools
      .filter((name) => !BUILTIN_TOOLS.some((t) => t.name === name))
      .map((name) => ({ name, desc: '本次会话中使用过的工具', source: '运行时' })),
  ].filter((t) => !query || `${t.name} ${t.desc}`.toLowerCase().includes(query.toLowerCase()));

  const mcpCount = (() => {
    try {
      const data = JSON.parse(mcp);
      if (Array.isArray(data)) return data.length;
      if (Array.isArray(data?.servers)) return data.servers.length;
      if (data && typeof data === 'object') return Object.keys(data).length;
    } catch {
      // ignore
    }
    return null;
  })();

  const useCommand = (name) => {
    setDraft(`/${name}`);
    setView('chat');
  };

  const useAgent = (name) => {
    setDraft(`用 ${name} 子代理：`);
    setView('chat');
  };

  const runPackage = async (verb) => {
    const source = pkgSource.trim();
    if (!source && verb !== 'update') return;
    await runPackageSource(verb, source);
  };

  const runPackageSource = async (verb, source) => {
    if (!source && verb !== 'update') return;
    setPkgBusy(true);
    setPkgOut('');
    try {
      const args = verb === 'update' ? ['update', '--extensions'] : [verb, source];
      const out = await invoke('pi_cli', { args });
      const text = (out?.stdout || out?.stderr || '').replace(/\x1b\[[0-9;]*m/g, '').trim();
      setPkgOut(out?.ok ? text : `操作失败：${text || 'pi 返回了错误'}`);
      await load();
    } catch (err) {
      setPkgOut(String(err?.message || err));
    } finally {
      setPkgBusy(false);
    }
  };

  const searchMarket = async () => {
    const query = marketQuery.trim();
    if (!query) return;
    setMarketBusy(true);
    try {
      const results = await invoke('npm_search', { query, size: 15 });
      setMarketResults(results);
    } catch (err) {
      setPkgOut(`市场搜索失败：${err?.message || err}`);
    } finally {
      setMarketBusy(false);
    }
  };

  const openAgentDir = async () => {
    try {
      const home = await invoke('home_dir');
      await invoke('open_path', { path: `${home}\\.pi\\agent` });
    } catch {
      // ignore
    }
  };

  const openCreator = (kind) => {
    setCreator(kind);
    setCreatorForm({ name: '', description: '', argumentHint: '', content: '' });
    setCreatorMsg('');
  };

  const saveCreator = async () => {
    if (!creatorForm.name.trim()) {
      setCreatorMsg('名称不能为空');
      return;
    }
    setCreatorBusy(true);
    setCreatorMsg('');
    try {
      const result = await invoke('save_pi_resource', {
        kind: creator,
        name: creatorForm.name,
        description: creatorForm.description,
        argumentHint: creatorForm.argumentHint,
        content: creatorForm.content,
      });
      setCreatorMsg(`已保存：${result.path}。发送 /reload 或重启 pi 后出现。`);
      await load();
    } catch (err) {
      setCreatorMsg(`保存失败：${err?.message || err}`);
    } finally {
      setCreatorBusy(false);
    }
  };

  const empty = (text) => (
    <div className="page-empty">
      <div>
        <div>{text}</div>
        <div className="empty-actions">
          <button className="btn secondary" onClick={openAgentDir}>打开全局目录</button>
          <button className="btn secondary" onClick={load}>重新扫描</button>
        </div>
      </div>
    </div>
  );

  const commandCard = (c) => (
    <button key={`${c.source}:${c.name}`} className="cap-card" onClick={() => useCommand(c.name)}>
      <div className="cap-card-icon">
        {c.source === 'skill' ? <BookOpen size={15} /> : c.source === 'prompt' ? <Command size={15} /> : <PlugZap size={15} />}
      </div>
      <div className="cap-card-main">
        <div className="cap-card-title">{c.name.replace(/^skill:/, '')}</div>
        <div className="cap-card-desc">{c.description || '无描述'}</div>
        <div className="cap-card-meta">
          <span className="pill">{c.source}</span>
          {c.sourceInfo?.scope ? <span>{c.sourceInfo.scope}</span> : null}
          {c.sourceInfo?.path ? <code title={c.sourceInfo.path}>{c.sourceInfo.path.split(/[\\/]/).slice(-2).join('/')}</code> : null}
        </div>
      </div>
      <span className="cap-use">使用</span>
    </button>
  );

  return (
    <PageShell
      title="技能与工具"
      subtitle="官方 pi 加载的 skills、prompt templates、扩展命令、工具、子代理与 MCP"
      actions={<button className="btn secondary" onClick={load} disabled={loading}><RefreshCw size={13} className={loading ? 'spin' : ''} /> 刷新</button>}
      tabs={[
        { id: 'skills', label: '技能', count: skills.length },
        { id: 'prompts', label: '提示模板', count: prompts.length },
        { id: 'commands', label: '扩展命令', count: extensionCommands.length },
        { id: 'tools', label: '工具', count: tools.length },
        { id: 'agents', label: '子代理', count: agents.length },
        { id: 'market', label: '市场', count: marketResults.length },
        { id: 'mcp', label: 'MCP', count: mcpCount },
      ]}
      tab={tab}
      onTab={setTab}
      search={query}
      onSearch={setQuery}
      searchPlaceholder="搜索技能、命令或工具…"
    >
      {error ? <div className="page-error">无法读取 pi 命令列表：{error}</div> : null}
      {loading && !commands.length ? <div className="page-empty">正在读取官方 pi 的资源…</div> : null}

      {tab === 'skills' ? (
        <>
          <div className="cap-toolbar">
            <button className="btn primary" onClick={() => openCreator('skill')}><Plus size={13} /> 新建技能</button>
            <button className="btn ghost" onClick={openAgentDir}>打开目录</button>
          </div>
          <div className="cap-list">
            {skills.map(commandCard)}
            {!skills.length && !loading ? empty('没有发现 skills。可放到 ~/.pi/agent/skills 或项目 .pi/skills。') : null}
          </div>
        </>
      ) : null}

      {tab === 'prompts' ? (
        <>
          <div className="cap-toolbar">
            <button className="btn primary" onClick={() => openCreator('prompt')}><Plus size={13} /> 新建提示模板</button>
            <button className="btn ghost" onClick={openAgentDir}>打开目录</button>
          </div>
          <div className="cap-list">
            {prompts.map(commandCard)}
            {!prompts.length && !loading ? empty('没有发现 prompt templates。可放到 ~/.pi/agent/prompts 或项目 .pi/prompts。') : null}
          </div>
        </>
      ) : null}

      {tab === 'commands' ? (
        <>
          <div className="cap-list">
            {extensionCommands.map(commandCard)}
            {!extensionCommands.length && !loading ? empty('没有扩展命令。安装扩展后在这里查看。') : null}
          </div>
          <div className="page-section">
            <div className="page-section-head"><Boxes size={14} /> 已安装的 pi 包</div>
            <pre className="page-pre">{packages || '（无已安装包）'}</pre>
            <div className="pkg-form">
              <input className="field-input mono" value={pkgSource} onChange={(e) => setPkgSource(e.target.value)} placeholder="npm:@scope/package 或 GitHub 地址" spellCheck={false} />
              <button className="btn primary" onClick={() => runPackage('install')} disabled={pkgBusy || !pkgSource.trim()}><Download size={12} /> 安装</button>
              <button className="btn secondary" onClick={() => runPackage('remove')} disabled={pkgBusy || !pkgSource.trim()}><Trash2 size={12} /> 卸载</button>
              <button className="btn secondary" onClick={() => runPackage('update')} disabled={pkgBusy}>更新</button>
            </div>
            {pkgOut ? <pre className="page-pre pkg-output">{pkgOut}</pre> : null}
          </div>
        </>
      ) : null}

      {tab === 'agents' ? (
        <div className="cap-list">
          {agents.filter((agent) => !query || `${agent.name} ${agent.description}`.toLowerCase().includes(query.toLowerCase())).map((agent) => (
            <button key={agent.path} className="cap-card" onClick={() => useAgent(agent.name)}>
              <div className="cap-card-icon"><Users size={15} /></div>
              <div className="cap-card-main">
                <div className="cap-card-title">{agent.name}</div>
                <div className="cap-card-desc">{agent.description}</div>
                <div className="cap-card-meta">
                  <span className="pill">子代理</span>
                  <span>工具：{agent.tools}</span>
                  <span>{agent.model}</span>
                </div>
              </div>
              <span className="cap-use">使用</span>
            </button>
          ))}
          {!agents.length && !loading ? empty('没有发现子代理。将 markdown 定义放到 ~/.pi/agent/agents。') : null}
        </div>
      ) : null}

      {tab === 'tools' ? (
        <div className="cap-list">
          {tools.map((tool) => (
            <div key={tool.name} className="cap-card static">
              <div className="cap-card-icon"><Wrench size={15} /></div>
              <div className="cap-card-main">
                <div className="cap-card-title">{tool.name}</div>
                <div className="cap-card-desc">{tool.desc}</div>
              </div>
              <span className="pill">{tool.source}</span>
            </div>
          ))}
          {!tools.length ? <div className="page-empty">没有匹配的工具。</div> : null}
        </div>
      ) : null}

      {tab === 'market' ? (
        <>
          <div className="market-search">
            <input
              className="field-input mono"
              value={marketQuery}
              onChange={(e) => setMarketQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') searchMarket(); }}
              placeholder="搜索 npm 包，例如 pi extension"
              spellCheck={false}
            />
            <button className="btn primary" onClick={searchMarket} disabled={marketBusy}><Download size={12} /> {marketBusy ? '搜索中…' : '搜索'}</button>
            <button
              className="btn ghost"
              title="在应用内打开 pi.dev 包目录"
              onClick={() => useStore.getState().openInBrowser('https://pi.dev/packages')}
            >
              <ExternalLink size={12} /> pi.dev
            </button>
          </div>
          <div className="cap-list market-list">
            {marketResults.map((item) => (
              <div key={item.name} className="cap-card static">
                <div className="cap-card-icon"><Boxes size={15} /></div>
                <div className="cap-card-main">
                  <div className="cap-card-title">{item.name} <span className="pill">{item.version}</span></div>
                  <div className="cap-card-desc">{item.description || '无描述'}</div>
                  <div className="cap-card-meta">{item.author ? <span>{item.author}</span> : null}</div>
                </div>
                <button className="btn secondary" onClick={() => runPackageSource('install', `npm:${item.name}`)} disabled={pkgBusy}><Download size={12} /> 安装</button>
              </div>
            ))}
            {!marketResults.length && !marketBusy ? <div className="page-empty">输入关键词搜索 npm 上的 pi 扩展包。</div> : null}
          </div>
          {pkgOut ? <pre className="page-pre pkg-output">{pkgOut}</pre> : null}
        </>
      ) : null}

      {tab === 'mcp' ? (
        <div className="page-section">
          <div className="page-section-head"><Terminal size={14} /> MCP 服务器</div>
          <div className="page-hint">官方 pi 会读取 <code>~/.pi/agent/mcp.json</code>（全局）和 <code>.pi/mcp.json</code>（项目）。在「设置 → pi 配置文件」里可以添加、编辑和测试连接。</div>
          <pre className="page-pre">{mcp || '（无 MCP 配置）'}</pre>
        </div>
      ) : null}

      {creator ? (
        <div className="modal-mask" onMouseDown={() => setCreator(null)}>
          <div className="cap-creator" onMouseDown={(event) => event.stopPropagation()}>
            <div className="settings-head">
              <div>
                <h2>{creator === 'skill' ? '新建技能' : '新建提示模板'}</h2>
                <p>{creator === 'skill' ? '创建 ~/.pi/agent/skills/<name>/SKILL.md' : '创建 ~/.pi/agent/prompts/<name>.md'}</p>
              </div>
              <button className="icon-btn" onClick={() => setCreator(null)}><X size={15} /></button>
            </div>
            <div className="cap-creator-body">
              <div className="form-grid">
                <label className="field-label">名称
                  <input className="field-input mono" value={creatorForm.name} onChange={(e) => setCreatorForm({ ...creatorForm, name: e.target.value })} placeholder={creator === 'skill' ? 'pdf-tools' : 'review'} spellCheck={false} />
                </label>
                <label className="field-label">描述
                  <input className="field-input" value={creatorForm.description} onChange={(e) => setCreatorForm({ ...creatorForm, description: e.target.value })} placeholder="用于命令列表和模型路由" />
                </label>
              </div>
              {creator === 'prompt' ? (
                <label className="field-label">参数提示
                  <input className="field-input mono" value={creatorForm.argumentHint} onChange={(e) => setCreatorForm({ ...creatorForm, argumentHint: e.target.value })} placeholder="[focus] 或 <path>" spellCheck={false} />
                </label>
              ) : null}
              <label className="field-label">正文
                <textarea
                  className="settings-json cap-creator-content"
                  value={creatorForm.content}
                  onChange={(e) => setCreatorForm({ ...creatorForm, content: e.target.value })}
                  placeholder={creator === 'skill' ? '# 说明\n\n在什么场景下使用，以及要遵循的步骤。' : '审查 ${1:-当前改动}，重点关注正确性和回归风险。'}
                  spellCheck={false}
                />
              </label>
              {creatorMsg ? <div className="settings-msg">{creatorMsg}</div> : null}
              <div className="settings-actions">
                <button className="btn primary" onClick={saveCreator} disabled={creatorBusy}><Save size={13} /> 保存资源</button>
                <button className="btn ghost" onClick={() => setCreator(null)}>关闭</button>
              </div>
              <div className="settings-hint">保存后需要重启 pi，或在会话里发送 <code>/reload</code>。技能使用递归目录发现；提示模板只加载直接子级 `.md`。</div>
            </div>
          </div>
        </div>
      ) : null}
    </PageShell>
  );
}
