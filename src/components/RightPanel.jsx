import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ArrowLeft, ChevronDown, Copy, ExternalLink, FileQuestion, FolderOpen, Quote, SquareTerminal, X } from 'lucide-react';
import { useStore } from '../store';
import FileTree from './FileTree';
import TerminalPanel from './TerminalPanel';
import BrowserPanel from './BrowserPanel';
import SheetPreview from './SheetPreview';
import DeckPreview from './DeckPreview';
import DocumentPreview from './DocumentPreview';
import PdfPreview from './PdfPreview';
import EpubPreview from './EpubPreview';
import DjvuPreview from './DjvuPreview';
import DrawioPreview from './DrawioPreview';
import TiffPreview from './TiffPreview';
import CodePreview, { isCodePath } from './CodePreview';
import Markdown from './Markdown';

function basename(path) {
  return (path || '').split(/[\\/]/).filter(Boolean).pop() || path;
}

function dirname(path) {
  const clean = (path || '').replace(/[\\/]+$/, '');
  return clean.slice(0, Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/')));
}

export default function RightPanel() {
  const logs = useStore((s) => s.logs);
  const info = useStore((s) => s.rpiInfo);
  const endRef = useRef(null);
  const [preview, setPreview] = useState(null);
  const [previewKind, setPreviewKind] = useState('text');
  const [previewText, setPreviewText] = useState('');
  const [previewData, setPreviewData] = useState('');
  const [previewError, setPreviewError] = useState(null);
  const [previewMessage, setPreviewMessage] = useState('');
  const [previewSheets, setPreviewSheets] = useState([]);
  const [previewDeck, setPreviewDeck] = useState(null);
  const [previewDocument, setPreviewDocument] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [archiveStack, setArchiveStack] = useState([]);
  const [termMode, setTermMode] = useState('shell');
  const termPct = useStore((s) => s.termPct);
  const setTermPct = useStore((s) => s.setTermPct);
  const browserOpen = useStore((s) => s.browserOpen);
  const setBrowserOpen = useStore((s) => s.setBrowserOpen);
  const [termCollapsed, setTermCollapsed] = useState(false);
  const panelRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [logs]);

  const openFile = async (entry) => {
    setBrowserOpen(false);
    setPreview(entry);
    setPreviewKind('text');
    setPreviewText('');
    setPreviewData('');
    setPreviewError(null);
    setPreviewMessage('');
    setPreviewSheets([]);
    setPreviewDeck(null);
    setPreviewDocument(null);
    setPreviewLoading(true);
    try {
      const result = await invoke('preview_file', { path: entry.path, maxBytes: 8 * 1024 * 1024 });
      if (result.kind === 'url') {
        setPreviewData(result.url);
        setPreviewKind(result.mime?.startsWith('image/') ? 'image' : 'pdf');
      } else if (result.kind === 'epub' || result.kind === 'djvu' || result.kind === 'tiff') {
        setPreviewData(result.url);
        setPreviewKind(result.kind);
      } else if (result.kind === 'archive') {
        setPreview(null);
        setArchiveStack((prev) => [...prev, { root: result.root, name: result.name || entry.name }]);
      } else if (result.kind === 'unsupported') {
        setPreviewKind('unsupported');
        setPreviewMessage(result.message || '');
      } else if (result.kind === 'deck') {
        setPreviewKind('deck');
        setPreviewDeck(result);
      } else if (result.kind === 'document') {
        setPreviewKind('document');
        setPreviewDocument(result);
      } else if (result.kind === 'sheet') {
        setPreviewKind('sheet');
        setPreviewSheets(result.sheets || []);
      } else if (result.kind === 'data') {
        setPreviewData(`data:${result.mime};base64,${result.data}`);
        setPreviewKind(result.mime.startsWith('image/') ? 'image' : result.mime === 'application/pdf' ? 'pdf' : 'html');
      } else if (result.kind === 'markdown') {
        setPreviewKind('markdown');
        setPreviewText(result.text || '');
      } else if (result.kind === 'drawio') {
        setPreviewKind('drawio');
        setPreviewText(result.text || '');
      } else {
        setPreviewKind('text');
        setPreviewText(result.text || '');
      }
    } catch (err) {
      setPreviewError(String(err?.message || err));
    } finally {
      setPreviewLoading(false);
    }
  };

  const closePreview = () => {
    setPreview(null);
    setPreviewText('');
    setPreviewData('');
    setPreviewError(null);
    setPreviewMessage('');
    setPreviewSheets([]);
    setPreviewDeck(null);
    setPreviewDocument(null);
    setPreviewLoading(false);
  };

  const archiveRoot = archiveStack.length ? archiveStack[archiveStack.length - 1].root : null;
  const archiveName = archiveStack.length ? archiveStack[archiveStack.length - 1].name : '';

  const exitArchive = () => {
    const current = archiveStack[archiveStack.length - 1];
    if (current?.root) {
      invoke('cleanup_preview_dir', { path: current.root }).catch(() => {});
    }
    setArchiveStack((prev) => prev.slice(0, -1));
  };

  const previewFileActions = preview ? (
    <div className="preview-file-actions">
      <button className="btn primary" onClick={() => invoke('open_path', { path: preview.path }).catch(() => {})}>
        <ExternalLink size={13} /> 用默认程序打开
      </button>
      <button className="btn secondary" onClick={() => invoke('reveal_path', { path: preview.path }).catch(() => {})}>
        <FolderOpen size={13} /> 打开所在文件夹
      </button>
    </div>
  ) : null;

  const openBrowser = () => {
    const st = useStore.getState();
    if (!st.browserTabs.length) st.createBrowserTab();
    if (st.rightWidth < 390) st.setRightWidth(390);
    st.setBrowserOpen(true);
    setPreview(null);
  };

  const startTermResize = (event) => {
    event.preventDefault();
    const height = panelRef.current?.getBoundingClientRect().height || 600;
    const startY = event.clientY;
    const startPct = termPct;
    document.body.classList.add('pane-resizing');
    const onMove = (moveEvent) => {
      const next = Math.min(75, Math.max(18, startPct + ((startY - moveEvent.clientY) / height) * 100));
      setTermPct(next);
    };
    const onUp = () => {
      document.body.classList.remove('pane-resizing');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  };

  if (browserOpen) {
    return <BrowserPanel onClose={() => setBrowserOpen(false)} />;
  }

  return (
    <aside className="right-panel" ref={panelRef}>
      <div className={`right-files ${preview ? 'right-files-hidden' : ''}`}>
        <FileTree
          onOpenFile={openFile}
          onOpenBrowser={openBrowser}
          rootOverride={archiveRoot}
          archiveName={archiveName}
          archiveDepth={archiveStack.length}
          onExitArchive={exitArchive}
        />
        <div
          className="v-resizer"
          role="separator"
          aria-orientation="horizontal"
          title="拖动调整终端高度"
          onPointerDown={startTermResize}
          onDoubleClick={() => setTermPct(38)}
          style={termCollapsed ? { display: 'none' } : undefined}
        />
        <div
          className={`terminal ${termCollapsed ? 'collapsed' : ''}`}
          style={termCollapsed ? undefined : { height: `${termPct}%`, flex: `0 0 ${termPct}%` }}
        >
          <div className="terminal-tab">
            <SquareTerminal size={13} />
            <button className={`term-tab-btn ${termMode === 'shell' ? 'active' : ''}`} onClick={() => setTermMode('shell')}>终端</button>
            <button className={`term-tab-btn ${termMode === 'logs' ? 'active' : ''}`} onClick={() => setTermMode('logs')}>日志</button>
            <button
              className="term-collapse"
              title={termCollapsed ? '展开终端' : '折叠终端'}
              aria-label={termCollapsed ? '展开终端' : '折叠终端'}
              onClick={() => setTermCollapsed((value) => !value)}
            >
              <ChevronDown size={12} className={termCollapsed ? 'collapsed' : ''} />
            </button>
          </div>
          {termMode === 'shell' ? (
            <TerminalPanel workspace={info?.workspace} />
          ) : (
            <div className="terminal-body">
              {logs.length === 0 ? (
                <div className="term-line muted">pi {info?.pid ? `pid ${info.pid}` : '未连接'} · 等待输出</div>
              ) : null}
              {logs.map((log, i) => (
                <div key={i} className={`term-line ${log.stream || ''}`}>
                  {log.stream ? <span className="term-stream">{log.stream}</span> : null}
                  <span>{log.line}</span>
                </div>
              ))}
              <div ref={endRef} />
            </div>
          )}
        </div>
      </div>

      {preview ? (
        <div className="preview-pane">
          <div className="preview-head">
            <button className="preview-btn" onClick={closePreview} title="返回文件树"><ArrowLeft size={14} /></button>
            <span className="preview-name" title={preview.path}>{basename(preview.path)}</span>
            <button
              className="preview-btn"
              title="默认程序打开"
              onClick={() => invoke('open_path', { path: preview.path }).catch(() => {})}
            >
              <ExternalLink size={13} />
            </button>
            <button
              className="preview-btn"
              title="在资源管理器中显示"
              onClick={() => invoke('reveal_path', { path: preview.path }).catch(() => {})}
            >
              <FolderOpen size={13} />
            </button>
            <button
              className="preview-btn"
              title="复制文件路径"
              onClick={() => {
                const task = navigator.clipboard?.writeText?.(preview.path);
                if (!task) {
                  useStore.getState().addLog({ stream: 'ui', line: '当前环境不支持剪贴板，路径：' + preview.path });
                  return;
                }
                task
                  .then(() => useStore.getState().pushToast('路径已复制'))
                  .catch(() => useStore.getState().addLog({ stream: 'ui', line: '复制路径失败' }));
              }}
            >
              <Copy size={13} />
            </button>
            <button
              className="preview-btn"
              title="引用到输入框"
              onClick={() => {
                const root = String(useStore.getState().rpiInfo?.workspace || '').replace(/\\/g, '/');
                const path = String(preview.path || '').replace(/\\/g, '/');
                const reference = root && path.toLowerCase().startsWith(`${root.toLowerCase()}/`)
                  ? path.slice(root.length + 1)
                  : path;
                window.dispatchEvent(new CustomEvent('pi:insert', { detail: `@${reference} ` }));
                useStore.getState().pushToast('已引用到输入框');
              }}
            >
              <Quote size={13} />
            </button>
            <button className="preview-btn" title="关闭预览" onClick={closePreview}><X size={13} /></button>
          </div>
          <div className="preview-path" title={preview.path}>{preview.path}</div>
          {previewLoading ? (
            <div className="preview-loading">正在读取文件…</div>
          ) : previewError ? (
            <div className="preview-unsupported">
              <FileQuestion size={28} />
              <strong>无法预览这个文件</strong>
              <p>{previewError}</p>
              {previewFileActions}
            </div>
          ) : previewKind === 'unsupported' ? (
            <div className="preview-unsupported">
              <FileQuestion size={28} />
              <strong>该格式暂不支持内置预览</strong>
              <p>{previewMessage || '这是二进制或尚未支持的文件类型。可以用默认程序打开，或在 Windows 资源管理器中定位到它。'}</p>
              {previewFileActions}
            </div>
          ) : previewKind === 'image' ? (
            <div className="preview-media"><img src={previewData} alt={basename(preview.path)} /></div>
          ) : previewKind === 'markdown' ? (
            <div className="preview-markdown"><Markdown text={previewText} /></div>
          ) : previewKind === 'deck' ? (
            <DeckPreview slides={previewDeck?.slides || []} slideCount={previewDeck?.slideCount || 0} truncated={previewDeck?.truncated} />
          ) : previewKind === 'document' ? (
            <DocumentPreview paragraphs={previewDocument?.paragraphs || []} text={previewDocument?.text || ''} />
          ) : previewKind === 'sheet' ? (
            <SheetPreview sheets={previewSheets} fileName={basename(preview.path)} />
          ) : previewKind === 'pdf' ? (
            <PdfPreview src={previewData} title={basename(preview.path)} />
          ) : previewKind === 'epub' ? (
            <EpubPreview src={previewData} title={basename(preview.path)} />
          ) : previewKind === 'djvu' ? (
            <DjvuPreview src={previewData} title={basename(preview.path)} />
          ) : previewKind === 'drawio' ? (
            <DrawioPreview xml={previewText} title={basename(preview.path)} />
          ) : previewKind === 'tiff' ? (
            <TiffPreview src={previewData} title={basename(preview.path)} />
          ) : previewKind === 'html' ? (
            <iframe
              className="preview-frame"
              src={previewData}
              title={basename(preview.path)}
              sandbox="allow-forms allow-scripts allow-same-origin"
            />
          ) : isCodePath(preview.path) ? (
            <CodePreview path={preview.path} text={previewText} />
          ) : (
            <pre className="preview-body">{previewText || '读取中…'}</pre>
          )}
        </div>
      ) : null}
    </aside>
  );
}
