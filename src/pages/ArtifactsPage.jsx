import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Eye, FileImage, FileText, FolderOpen, RefreshCw, ExternalLink } from 'lucide-react';
import { useStore } from '../store';
import PageShell from './PageShell';

function fmtSize(bytes) {
  if (bytes > 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes > 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function fmtTime(sec) {
  if (!sec) return '—';
  return new Date(sec * 1000).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export default function ArtifactsPage() {
  const root = useStore((s) => s.rpiInfo?.workspace);
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [content, setContent] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = async () => {
    if (!root) return;
    setLoading(true);
    setError('');
    try {
      const list = await invoke('list_artifacts', { root, limit: 400 });
      setItems(list);
      if (selected) {
        const next = list.find((x) => x.path === selected.path);
        setSelected(next || null);
      }
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [root]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (tab === 'image' && !item.isImage) return false;
      if (tab === 'text' && !item.isText) return false;
      if (tab === 'other' && (item.isImage || item.isText)) return false;
      return !q || `${item.name} ${item.path}`.toLowerCase().includes(q);
    });
  }, [items, tab, query]);

  const openPreview = async (item) => {
    setSelected(item);
    setContent('');
    if (!item.isText) return;
    try {
      const text = await invoke('read_text_file', { path: item.path, maxBytes: 256 * 1024 });
      setContent(text);
    } catch (err) {
      setContent(`无法预览：${err?.message || err}`);
    }
  };

  return (
    <PageShell
      title="产物"
      subtitle={root ? `工作区最近修改的文件：${root}` : '打开一个工作区后查看产物'}
      actions={<button className="btn secondary" onClick={load} disabled={loading}><RefreshCw size={13} className={loading ? 'spin' : ''} /> 刷新</button>}
      tabs={[
        { id: 'all', label: '全部', count: items.length },
        { id: 'text', label: '文本/代码', count: items.filter((x) => x.isText).length },
        { id: 'image', label: '图片', count: items.filter((x) => x.isImage).length },
        { id: 'other', label: '其他', count: items.filter((x) => !x.isText && !x.isImage).length },
      ]}
      tab={tab}
      onTab={setTab}
      search={query}
      onSearch={setQuery}
      searchPlaceholder="搜索文件名或路径…"
    >
      {error ? <div className="page-error">{error}</div> : null}
      <div className="artifacts-layout">
        <div className="artifact-list">
          {filtered.map((item) => (
            <button
              key={item.path}
              className={`artifact-row ${selected?.path === item.path ? 'active' : ''}`}
              onClick={() => openPreview(item)}
              title={item.path}
            >
              <span className="artifact-icon">
                {item.isImage ? <FileImage size={14} /> : <FileText size={14} />}
              </span>
              <span className="artifact-main">
                <span className="artifact-name">{item.name}</span>
                <span className="artifact-dir">{item.dir}</span>
              </span>
              <span className="artifact-meta">
                <span>{fmtSize(item.size)}</span>
                <span>{fmtTime(item.modified)}</span>
              </span>
            </button>
          ))}
          {!filtered.length && !loading ? <div className="page-empty">没有匹配的产物。</div> : null}
        </div>
        <div className="artifact-detail">
          {selected ? (
            <>
              <div className="artifact-detail-head">
                <strong>{selected.name}</strong>
                <div>
                  <button className="preview-btn" title="默认程序打开" onClick={() => invoke('open_path', { path: selected.path }).catch(() => {})}><ExternalLink size={13} /></button>
                  <button className="preview-btn" title="打开所在文件夹" onClick={() => invoke('open_path', { path: selected.dir }).catch(() => {})}><FolderOpen size={13} /></button>
                </div>
              </div>
              <div className="artifact-detail-meta">
                <code>{selected.path}</code>
                <span>{fmtSize(selected.size)} · {fmtTime(selected.modified)}</span>
              </div>
              {selected.isText ? (
                <pre className="artifact-content">{content || '读取中…'}</pre>
              ) : (
                <div className="page-empty"><Eye size={14} /> 非文本文件，请用默认程序打开。</div>
              )}
            </>
          ) : (
            <div className="page-empty">选择左侧文件查看详情。</div>
          )}
        </div>
      </div>
    </PageShell>
  );
}
