import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Archive,
  ArrowUp,
  Check,
  ChevronRight,
  ChevronDown,
  Clipboard,
  Folder,
  FolderOpen,
  Globe,
  Home,
  Monitor,
  MoreHorizontal,
  RefreshCw,
  FileText,
  X,
} from 'lucide-react';
import { useStore } from '../store';

function basename(path) {
  return (path || '').split(/[\\/]/).filter(Boolean).pop() || path;
}

function parentPath(path) {
  const clean = String(path || '').replace(/[\\/]+$/, '');
  if (/^[a-zA-Z]:$/.test(clean)) return `${clean}/`;
  const index = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  if (index <= 0) return clean;
  if (/^[a-zA-Z]:/.test(clean) && index === 2) return `${clean.slice(0, 2)}/`;
  return clean.slice(0, index);
}

function normalizeInput(value, root, home) {
  let path = String(value || '').trim();
  if (!path) return '';
  if (path === '~') return home;
  if (path.startsWith('~/') || path.startsWith('~\\')) return `${home}/${path.slice(2).replace(/\\/g, '/')}`;
  path = path.replace(/\\/g, '/');
  if (/^[a-zA-Z]:$/.test(path)) return `${path}/`;
  if (!/^[a-zA-Z]:\//.test(path) && !path.startsWith('//')) {
    const base = String(root || home || '').replace(/\\/g, '/').replace(/\/+$/, '');
    path = `${base}/${path}`;
  }
  return path;
}

function TreeNode({ entry, depth, onOpenFile }) {
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const toggle = async () => {
    if (!entry.is_dir) return;
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (children || loading) return;
    setLoading(true);
    try {
      const list = await invoke('list_dir', { path: entry.path });
      setChildren(list);
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  };

  const Icon = entry.is_dir ? Folder : FileText;
  return (
    <>
      <button
        className={`tree-row ${entry.is_dir ? 'dir' : 'file'}`}
        style={{ paddingLeft: 10 + depth * 14 }}
        onClick={entry.is_dir ? toggle : () => onOpenFile?.(entry)}
        title={entry.path}
      >
        <span className="tree-caret">
          {entry.is_dir ? (open ? <ChevronDown size={12} /> : <ChevronRight size={12} />) : null}
        </span>
        <Icon size={14} className={entry.is_dir ? 'folder-icon' : 'file-icon'} />
        <span className="tree-name">{entry.name}</span>
      </button>
      {open ? (
        <div className="tree-children">
          {loading ? <div className="tree-note" style={{ paddingLeft: 32 + depth * 14 }}>读取中…</div> : null}
          {error ? <div className="tree-note error" style={{ paddingLeft: 32 + depth * 14 }}>Unable to read ({error})</div> : null}
          {(children || []).map((child) => (
            <TreeNode key={child.path} entry={child} depth={depth + 1} onOpenFile={onOpenFile} />
          ))}
        </div>
      ) : null}
    </>
  );
}

export default function FileTree({ onOpenFile, onOpenBrowser, rootOverride = null, archiveName = '', archiveDepth = 0, onExitArchive }) {
  const workspace = useStore((s) => s.rpiInfo?.workspace);
  const [root, setRoot] = useState(null);
  const [home, setHome] = useState('');
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [treeVersion, setTreeVersion] = useState(0);
  const menuRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const homePath = await invoke('home_dir');
        const target = rootOverride || workspace || homePath;
        const list = await invoke('list_dir', { path: target });
        if (cancelled) return;
        setHome(homePath);
        setRoot(target);
        setEntries(list);
        setPathInput(String(target).replace(/\//g, '\\'));
        setError('');
      } catch (err) {
        if (!cancelled) {
          setError(String(err?.message || err));
          setEntries([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [workspace, rootOverride]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false);
    };
    const key = (event) => { if (event.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', key);
    };
  }, [menuOpen]);

  const loadDir = async (path) => {
    if (!path) return;
    setLoading(true);
    setError('');
    try {
      const list = await invoke('list_dir', { path });
      setRoot(path);
      setEntries(list);
      setPathInput(String(path).replace(/\//g, '\\'));
      setMenuOpen(false);
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  };

  const submitPath = (event) => {
    event.preventDefault();
    const target = normalizeInput(pathInput, root, home);
    if (target) loadDir(target);
  };

  const goUp = () => {
    if (root) loadDir(parentPath(root));
  };

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(root || '');
    } catch {
      // Clipboard may be denied by the WebView; the path stays selectable.
    }
    setMenuOpen(false);
  };

  const title = archiveName || basename(root) || (root ? root : '用户目录');
  return (
    <div className="file-tree">
      {archiveName ? (
        <div className="archive-banner" title={archiveName}>
          <Archive size={12} />
          <span className="archive-banner-name">归档预览 · {archiveName}</span>
          <button className="archive-exit" onClick={onExitArchive} title={archiveDepth > 1 ? '返回上一级归档' : '退出归档并删除临时文件'}>
            {archiveDepth > 1 ? '返回上一级' : '退出归档'} <X size={11} />
          </button>
        </div>
      ) : null}
      <div className="rt-head">
        <Monitor size={14} />
        <span className="rt-title" title={root || ''}>{title}</span>
        <div className="rt-actions" ref={menuRef}>
          <button className="rt-menu" title="浏览器" onClick={onOpenBrowser}><Globe size={14} /></button>
          <button
            className={`rt-menu ${menuOpen ? 'active' : ''}`}
            title="目录操作"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((value) => !value)}
          >
            <MoreHorizontal size={15} />
          </button>
          {menuOpen ? (
            <div className="rt-menu-pop">
              <button className="menu-row" onClick={() => loadDir(root)}><RefreshCw size={12} /> 刷新目录</button>
              <button className="menu-row" onClick={() => { invoke('open_path', { path: root }).catch(() => {}); setMenuOpen(false); }}><FolderOpen size={12} /> 在资源管理器打开</button>
              <button className="menu-row" onClick={copyPath}><Clipboard size={12} /> 复制路径</button>
              <div className="menu-divider" />
              <button className="menu-row" onClick={() => { setTreeVersion((value) => value + 1); setMenuOpen(false); }}><ChevronRight size={12} /> 折叠全部</button>
              <button className="menu-row" onClick={() => loadDir(home)}><Home size={12} /> 用户目录</button>
              {workspace ? <button className="menu-row" onClick={() => loadDir(workspace)}><Check size={12} /> 工作区</button> : null}
            </div>
          ) : null}
        </div>
      </div>
      <form className="file-address" onSubmit={submitPath}>
        <button type="button" className="file-address-btn" title="上一级" onClick={goUp} disabled={!root || root === parentPath(root)}>
          <ArrowUp size={12} />
        </button>
        <input
          value={pathInput}
          onChange={(event) => setPathInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={'输入路径，例如 C:\\'}
          spellCheck={false}
          aria-label="文件路径"
        />
        <button type="submit" className="file-address-btn" title="跳转">
          <ChevronRight size={13} />
        </button>
      </form>
      {error ? <div className="file-address-error" title={error}>无法打开：{error}</div> : null}
      <div className="tree-scroll">
        {loading ? <div className="tree-note">读取目录…</div> : null}
        {entries.map((entry) => (
          <TreeNode key={`${root}-${treeVersion}-${entry.path}`} entry={entry} depth={0} onOpenFile={onOpenFile} />
        ))}
        {!loading && !entries.length ? <div className="tree-note">目录为空或无法读取</div> : null}
      </div>
    </div>
  );
}

