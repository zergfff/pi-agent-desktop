import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, ZoomIn, ZoomOut } from 'lucide-react';

let djvuReady = null;
function loadDjvu() {
  if (!djvuReady) {
    djvuReady = (async () => {
      const module = await import('djvu-rs');
      await module.default();
      return module;
    })().catch((err) => {
      djvuReady = null;
      throw err;
    });
  }
  return djvuReady;
}

export default function DjvuPreview({ src, title }) {
  const canvasRef = useRef(null);
  const docRef = useRef(null);
  const renderRef = useRef(async () => {});
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState('');
  const [pages, setPages] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [zoom, setZoom] = useState(100);

  useEffect(() => {
    let cancelled = false;
    let doc = null;

    (async () => {
      setLoading(true);
      setError('');
      setPageIndex(0);
      try {
        const response = await fetch(src);
        if (!response.ok) throw new Error(`读取 DjVu 失败（HTTP ${response.status}）`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        const module = await loadDjvu();
        if (cancelled) return;

        doc = module.WasmDocument.from_bytes(bytes);
        docRef.current = doc;
        setPages(doc.page_count());

        renderRef.current = async (index, percent) => {
          if (!docRef.current) return;
          const canvas = canvasRef.current;
          if (!canvas) return;
          setRendering(true);
          let page;
          try {
            page = docRef.current.page(index);
            const dpi = Math.max(50, Math.round(120 * (percent / 100)));
            const width = page.width_at(dpi);
            const height = page.height_at(dpi);
            const pixels = page.render(dpi);
            canvas.width = width;
            canvas.height = height;
            canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0);
          } finally {
            try { page?.free(); } catch {}
            if (!cancelled) setRendering(false);
          }
        };

        await renderRef.current(0, zoom);
        if (!cancelled) setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setError(String(err?.message || err));
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      try { doc?.free(); } catch {}
      docRef.current = null;
      renderRef.current = async () => {};
    };
  }, [src]);

  useEffect(() => {
    if (loading || !docRef.current) return;
    renderRef.current(pageIndex, zoom).catch((err) => setError(String(err?.message || err)));
  }, [pageIndex, zoom, loading]);

  const go = (delta) => {
    const next = Math.min(pages - 1, Math.max(0, pageIndex + delta));
    if (next !== pageIndex) setPageIndex(next);
  };

  return (
    <div className="djvu-preview">
      <div className="djvu-toolbar">
        <div className="djvu-title">
          <strong>{title || 'DjVu'}</strong>
          {pages ? <span>{Math.min(pageIndex + 1, pages)} / {pages}</span> : null}
        </div>
        <div className="djvu-actions">
          <button className="preview-btn" title="上一页" onClick={() => go(-1)} disabled={pageIndex <= 0}><ChevronLeft size={15} /></button>
          <button className="preview-btn" title="下一页" onClick={() => go(1)} disabled={pageIndex >= pages - 1}><ChevronRight size={15} /></button>
          <span className="djvu-sep" />
          <button className="preview-btn" title="缩小" onClick={() => setZoom((value) => Math.max(50, value - 25))}><ZoomOut size={14} /></button>
          <span className="djvu-zoom">{zoom}%</span>
          <button className="preview-btn" title="放大" onClick={() => setZoom((value) => Math.min(300, value + 25))}><ZoomIn size={14} /></button>
        </div>
      </div>
      <div className="djvu-stage">
        {loading ? <div className="epub-state"><Loader2 size={18} className="spin" /> 正在解析 DjVu…</div> : null}
        {error ? <div className="epub-state error">{error}</div> : null}
        <canvas ref={canvasRef} className="djvu-canvas" />
        {rendering ? <div className="djvu-rendering"><Loader2 size={14} className="spin" /> 渲染中…</div> : null}
      </div>
    </div>
  );
}
