import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, List, Loader2 } from 'lucide-react';

function flattenToc(items, depth = 0) {
  const out = [];
  for (const item of items || []) {
    out.push({ label: item.label?.trim() || '未命名章节', href: item.href, depth });
    if (item.subitems?.length) out.push(...flattenToc(item.subitems, depth + 1));
  }
  return out;
}

export default function EpubPreview({ src, title }) {
  const hostRef = useRef(null);
  const bookRef = useRef(null);
  const renditionRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [meta, setMeta] = useState({ title: title || 'EPUB', author: '' });
  const [toc, setToc] = useState([]);
  const [chapter, setChapter] = useState('');
  const [tocOpen, setTocOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let book;
    let rendition;

    (async () => {
      setLoading(true);
      setError('');
      try {
        const response = await fetch(src);
        if (!response.ok) throw new Error(`读取 EPUB 失败（HTTP ${response.status}）`);
        const buffer = await response.arrayBuffer();
        const ePub = (await import('epubjs')).default;
        if (cancelled) return;

        book = ePub(buffer);
        bookRef.current = book;
        rendition = book.renderTo(hostRef.current, {
          width: '100%',
          height: '100%',
          flow: 'paginated',
          spread: 'none',
          manager: 'default',
          allowScriptedContent: false,
        });
        renditionRef.current = rendition;

        await rendition.display();
        if (cancelled) return;

        const [metadata, navigation] = await Promise.all([
          book.loaded.metadata.catch(() => ({})),
          book.loaded.navigation.catch(() => ({ toc: [] })),
        ]);
        if (cancelled) return;

        const items = flattenToc(navigation.toc);
        setToc(items);
        setMeta({
          title: metadata.title || title || 'EPUB',
          author: metadata.creator || '',
        });
        setChapter(items[0]?.label || '');

        rendition.on('relocated', (location) => {
          const href = location?.start?.href || '';
          const current = items.find((item) => item.href && (href === item.href || href.endsWith(item.href) || item.href.endsWith(href)));
          if (current) setChapter(current.label);
        });
      } catch (err) {
        if (!cancelled) setError(String(err?.message || err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      try { rendition?.destroy(); } catch {}
      try { book?.destroy(); } catch {}
      bookRef.current = null;
      renditionRef.current = null;
    };
  }, [src, title]);

  const go = (direction) => {
    if (!renditionRef.current) return;
    if (direction < 0) renditionRef.current.prev();
    else renditionRef.current.next();
  };

  const openChapter = (href) => {
    if (!renditionRef.current || !href) return;
    renditionRef.current.display(href).catch(() => {});
    setTocOpen(false);
  };

  return (
    <div className="epub-preview">
      <div className="epub-toolbar">
        <div className="epub-title" title={meta.author ? `${meta.title} · ${meta.author}` : meta.title}>
          <strong>{meta.title}</strong>
          {meta.author ? <span>{meta.author}</span> : null}
        </div>
        <div className="epub-actions">
          <button className={`preview-btn ${tocOpen ? 'active' : ''}`} title="目录" onClick={() => setTocOpen((open) => !open)}>
            <List size={14} />
          </button>
          <button className="preview-btn" title="上一页" onClick={() => go(-1)}><ChevronLeft size={15} /></button>
          <button className="preview-btn" title="下一页" onClick={() => go(1)}><ChevronRight size={15} /></button>
        </div>
      </div>
      <div className={`epub-body ${tocOpen ? 'with-toc' : ''}`}>
        {tocOpen ? (
          <div className="epub-toc">
            <div className="epub-toc-head">目录 <span>{toc.length}</span></div>
            {toc.map((item) => (
              <button
                key={`${item.href}-${item.label}`}
                className={item.label === chapter ? 'active' : ''}
                style={{ paddingLeft: 10 + item.depth * 12 }}
                onClick={() => openChapter(item.href)}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
        <div className="epub-stage-wrap">
          {loading ? <div className="epub-state"><Loader2 size={18} className="spin" /> 正在解析 EPUB…</div> : null}
          {error ? <div className="epub-state error">{error}</div> : null}
          <div ref={hostRef} className="epub-stage" />
        </div>
      </div>
    </div>
  );
}
