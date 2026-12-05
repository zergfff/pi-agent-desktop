import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Archive, Download, FolderOpen, GitBranch, Info, RefreshCw, X } from 'lucide-react';
import { request } from '../rpc';
import { useStore } from '../store';

function number(value) {
  if (value === null || value === undefined) return '—';
  return Number(value).toLocaleString('zh-CN');
}

function money(value) {
  if (value === null || value === undefined) return '—';
  return `$${Number(value).toFixed(4)}`;
}

function conversationMarkdown(messages, title) {
  const lines = [`# ${title || 'PI Agent 对话'}`, '', `> 导出时间：${new Date().toLocaleString('zh-CN')}`, ''];
  for (const message of messages || []) {
    const role = message.role === 'user' ? '用户' : '助手';
    lines.push(`## ${role}`, '');
    for (const block of message.blocks || []) {
      if (block.type === 'text' && block.text) {
        lines.push(block.text, '');
      } else if (block.type === 'image') {
        lines.push(`[图片${block.name ? `：${block.name}` : ''}]`, '');
      } else if (block.type === 'tool') {
        lines.push(`### 工具：${block.name || 'tool'}`, '');
        if (block.args) {
          lines.push('```json', typeof block.args === 'string' ? block.args : JSON.stringify(block.args, null, 2), '```', '');
        }
        if (block.output) {
          lines.push('```text', String(block.output), '```', '');
        }
      }
    }
  }
  return `${lines.join('\n').trim()}\n`;
}

export default function SessionInfoDialog() {
  const open = useStore((s) => s.sessionInfoOpen);
  const close = useStore((s) => s.closeSessionInfo);
  const activeId = useStore((s) => s.activeSessionId);
  const workspace = useStore((s) => s.workspace || s.rpiInfo?.workspace || '');
  const messages = useStore((s) => s.messages);
  const [stats, setStats] = useState(null);
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [showCompact, setShowCompact] = useState(false);
  const [tree, setTree] = useState([]);
  const [treeOpen, setTreeOpen] = useState(false);
  const [treeLoading, setTreeLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    setMessage('');
    try {
      const [statsData, stateData] = await Promise.all([
        request('get_session_stats', {}, 15000),
        request('get_state', {}, 15000),
      ]);
      setStats(statsData);
      setState(stateData);
    } catch (err) {
      setMessage(`读取会话信息失败：${err?.message || err}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    load();
    setShowCompact(false);
    setInstructions('');
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!open) return null;

  const context = stats?.contextUsage;
  const percent = context?.percent ?? (context?.tokens && context?.contextWindow
    ? (context.tokens / context.contextWindow) * 100
    : null);

  const exportHtml = async () => {
    setBusy(true);
    setMessage('');
    try {
      const result = await request('export_html', {}, 60000);
      const rawPath = result?.path || '';
      const path = rawPath && !/^(?:[A-Za-z]:[\\/]|\/)/.test(rawPath) && workspace
        ? `${workspace.replace(/[\\/]+$/, '')}\\${rawPath.replace(/^[\\/]+/, '')}`
        : rawPath;
      setMessage(path ? `已导出 HTML：${path}` : '已导出 HTML');
      if (path) await invoke('reveal_path', { path }).catch(() => {});
    } catch (err) {
      setMessage(`导出失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const exportJsonl = async () => {
    if (!stats?.sessionFile) return;
    setBusy(true);
    setMessage('');
    try {
      const path = await invoke('export_session_jsonl', { source: stats.sessionFile });
      if (path) {
        setMessage(`已导出 JSONL：${path}`);
        await invoke('reveal_path', { path }).catch(() => {});
      } else {
        setMessage('已取消导出。');
      }
    } catch (err) {
      setMessage(`导出失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const exportMarkdownFile = async () => {
    setBusy(true);
    setMessage('');
    try {
      const title = state?.sessionName || 'PI Agent 对话';
      const safeTitle = title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) || 'pi-conversation';
      const path = await invoke('export_markdown', {
        content: conversationMarkdown(messages, title),
        suggestedName: `${safeTitle}.md`,
      });
      if (path) {
        setMessage(`已导出 Markdown：${path}`);
        await invoke('reveal_path', { path }).catch(() => {});
      } else {
        setMessage('已取消导出。');
      }
    } catch (err) {
      setMessage(`导出 Markdown 失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const compact = async () => {
    setBusy(true);
    setMessage('');
    try {
      await request('compact', instructions.trim() ? { instructions: instructions.trim() } : {}, 180000);
      setMessage('上下文已压缩；原始 session 条目仍保留。');
      setShowCompact(false);
      setInstructions('');
      await load();
    } catch (err) {
      setMessage(`压缩失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const loadTree = async () => {
    setTreeLoading(true);
    setMessage('');
    try {
      const data = await request('get_tree', {}, 15000);
      setTree(Array.isArray(data?.tree) ? data.tree : []);
      setTreeOpen(true);
    } catch (err) {
      setMessage(`读取会话树失败：${err?.message || err}`);
    } finally {
      setTreeLoading(false);
    }
  };

  const flattenTree = (nodes, depth = 0, out = []) => {
    for (const node of nodes || []) {
      const entry = node.entry || {};
      const message = entry.message || {};
      let label = message.role || entry.type || 'entry';
      let text = '';
      const content = message.content;
      if (typeof content === 'string') text = content;
      else if (Array.isArray(content)) {
        text = content.map((part) => part?.text || part?.name || part?.type || '').filter(Boolean).join(' ');
      }
      if (!text && entry.type) text = entry.type;
      out.push({ id: entry.id || '', label, text: String(text).replace(/\s+/g, ' ').slice(0, 180), depth });
      flattenTree(node.children, depth + 1, out);
    }
    return out;
  };

  return (
    <div className="modal-mask" onMouseDown={close}>
      <div className="session-info-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="settings-head">
          <div>
            <h2><Info size={15} /> 会话信息</h2>
            <p>当前 pi 会话的统计、上下文、导出与压缩</p>
          </div>
          <button className="icon-btn" onClick={close}><X size={15} /></button>
        </div>
        <div className="session-info-body">
          {loading && !stats ? <div className="page-empty">读取中…</div> : null}
          {message ? <div className="settings-msg">{message}</div> : null}
          <div className="session-info-grid">
            <div><span>会话名称</span><strong>{state?.sessionName || '未命名'}</strong></div>
            <div><span>会话 ID</span><code>{state?.sessionId || activeId || '—'}</code></div>
            <div className="wide"><span>会话文件</span><code className="wrap">{stats?.sessionFile || state?.sessionFile || '—'}</code></div>
            <div><span>用户消息</span><strong>{number(stats?.userMessages)}</strong></div>
            <div><span>助手消息</span><strong>{number(stats?.assistantMessages)}</strong></div>
            <div><span>工具调用</span><strong>{number(stats?.toolCalls)}</strong></div>
            <div><span>工具结果</span><strong>{number(stats?.toolResults)}</strong></div>
            <div><span>输入 token</span><strong>{number(stats?.tokens?.input)}</strong></div>
            <div><span>输出 token</span><strong>{number(stats?.tokens?.output)}</strong></div>
            <div><span>缓存读 / 写</span><strong>{number(stats?.tokens?.cacheRead)} / {number(stats?.tokens?.cacheWrite)}</strong></div>
            <div><span>总 token</span><strong>{number(stats?.tokens?.total)}</strong></div>
            <div><span>累计费用</span><strong>{money(stats?.cost)}</strong></div>
            <div><span>上下文</span><strong>{context ? `${number(context.tokens)} / ${number(context.contextWindow)}` : '—'}{percent !== null ? ` · ${Math.round(percent)}%` : ''}</strong></div>
          </div>

          {showCompact ? (
            <div className="session-compact-box">
              <label className="field-label">压缩指令（可选）
                <input className="field-input" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="例如：保留 API 设计决策和未完成事项" />
              </label>
              <div className="settings-actions">
                <button className="btn primary" onClick={compact} disabled={busy}><Archive size={13} /> 开始压缩</button>
                <button className="btn ghost" onClick={() => setShowCompact(false)}>取消</button>
              </div>
            </div>
          ) : null}

          {treeOpen ? (
            <div className="session-tree-box">
              <div className="page-section-head"><GitBranch size={13} /> 会话树 · {flattenTree(tree).length} 个条目</div>
              <div className="session-tree-list">
                {flattenTree(tree).map((node, index) => (
                  <div key={`${node.id}-${index}`} className="session-tree-row" style={{ paddingLeft: `${8 + node.depth * 14}px` }}>
                    <span className={`pill ${node.label === 'user' ? 'warn' : ''}`}>{node.label}</span>
                    <span>{node.text || '（空）'}</span>
                    {node.id ? <code>{node.id.slice(0, 8)}</code> : null}
                  </div>
                ))}
                {!tree.length ? <div className="model-empty">空会话没有树条目。</div> : null}
              </div>
            </div>
          ) : null}

          <div className="settings-actions session-info-actions">
            <button className="btn secondary" onClick={load} disabled={loading || busy}><RefreshCw size={13} className={loading ? 'spin' : ''} /> 刷新</button>
            <button className="btn secondary" onClick={loadTree} disabled={treeLoading || busy}><GitBranch size={13} className={treeLoading ? 'spin' : ''} /> 会话树</button>
            <button className="btn secondary" onClick={exportHtml} disabled={busy}><Download size={13} /> 导出 HTML</button>
            <button className="btn secondary" onClick={exportMarkdownFile} disabled={busy || !messages.length}><Download size={13} /> 导出 Markdown</button>
            <button className="btn secondary" onClick={exportJsonl} disabled={busy || !stats?.sessionFile}><Download size={13} /> 导出 JSONL</button>
            <button className="btn secondary" onClick={() => setShowCompact((value) => !value)} disabled={busy}><Archive size={13} /> 压缩上下文</button>
            <button className="btn ghost" onClick={() => stats?.sessionFile && invoke('reveal_path', { path: stats.sessionFile }).catch(() => {})} disabled={!stats?.sessionFile}><FolderOpen size={13} /> 在文件夹中显示</button>
          </div>
          <div className="settings-hint">会话统计来自 pi RPC 的 <code>get_session_stats</code>；导出和压缩分别调用 <code>export_html</code> 与 <code>compact</code>。</div>
        </div>
      </div>
    </div>
  );
}
