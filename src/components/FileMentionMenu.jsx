import { useEffect, useMemo, useRef } from 'react';
import { FileText, Search } from 'lucide-react';

export default function FileMentionMenu({ files, query, onQuery, onPick, onClose, loading }) {
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files
      .filter((file) => !q || `${file.name} ${file.rel}`.toLowerCase().includes(q))
      .slice(0, 40);
  }, [files, query]);

  return (
    <>
      <div className="popover-mask" onClick={onClose} />
      <div className="mention-menu">
        <div className="popover-search">
          <Search size={13} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="搜索文件…"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'Enter' && filtered[0]) onPick(filtered[0]);
            }}
          />
        </div>
        <div className="mention-list">
          {filtered.map((file) => (
            <button key={file.path} className="mention-row" onClick={() => onPick(file)} title={file.path}>
              <FileText size={13} />
              <span>{file.name}</span>
              <code>{file.rel}</code>
            </button>
          ))}
          {!filtered.length ? <div className="model-empty">{loading ? '正在读取工作区…' : '没有匹配的文件'}</div> : null}
        </div>
      </div>
    </>
  );
}
