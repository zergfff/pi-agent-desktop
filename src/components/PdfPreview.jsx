import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { TextLayerBuilder } from 'pdfjs-dist/web/pdf_viewer.mjs';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, FileWarning, Maximize2, Minus, Plus } from 'lucide-react';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;

function PdfPage({ pdf, pageNumber, zoom, scrollRef }) {
  const holderRef = useRef(null);
  const canvasRef = useRef(null);
  const textLayerRef = useRef(null);
  const pageRef = useRef(null);
  const renderRef = useRef(null);
  const [visible, setVisible] = useState(pageNumber <= 2);
  const [ratio, setRatio] = useState(612 / 792);
  const [contentWidth, setContentWidth] = useState(0);
  const [pageReady, setPageReady] = useState(0);

  useEffect(() => {
    const root = scrollRef.current;
    const holder = holderRef.current;
    if (!root || !holder) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { root, rootMargin: '1200px 0px' },
    );
    observer.observe(holder);
    return () => observer.disconnect();
  }, [scrollRef]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return undefined;
    const update = () => setContentWidth(Math.max(120, root.clientWidth - 24));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    return () => observer.disconnect();
  }, [scrollRef]);

  useEffect(() => {
    if (!visible || pageRef.current) return undefined;
    let cancelled = false;
    pdf.getPage(pageNumber).then((page) => {
      if (cancelled) return;
      pageRef.current = page;
      const viewport = page.getViewport({ scale: 1 });
      setRatio(viewport.width / viewport.height);
      setPageReady((value) => value + 1);
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pdf, pageNumber, visible]);

  useEffect(() => {
    const page = pageRef.current;
    const canvas = canvasRef.current;
    if (!page || !canvas || !visible || !contentWidth) return undefined;
    const base = page.getViewport({ scale: 1 });
    const targetWidth = Math.max(80, contentWidth * zoom);
    const viewport = page.getViewport({ scale: targetWidth / base.width });
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
    canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return undefined;
    renderRef.current?.cancel();
    const task = page.render({
      canvasContext: context,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
    });
    renderRef.current = task;
    task.promise.catch((error) => {
      if (error?.name !== 'RenderingCancelledException') {
        // The page stays blank only for this page; the rest of the document
        // remains usable if a single malformed page fails to render.
      }
    });
    return () => {
      task.cancel();
      if (renderRef.current === task) renderRef.current = null;
    };
  }, [visible, zoom, contentWidth, pageReady]);

  useEffect(() => {
    const page = pageRef.current;
    const host = textLayerRef.current;
    if (!page || !host || !visible || !contentWidth) return undefined;
    const base = page.getViewport({ scale: 1 });
    const targetWidth = Math.max(80, contentWidth * zoom);
    const viewport = page.getViewport({ scale: targetWidth / base.width });
    host.replaceChildren();
    const builder = new TextLayerBuilder({ pdfPage: page });
    builder.div.classList.add('pdf-text-layer');
    builder.div.style.setProperty('--scale-factor', String(viewport.scale));
    host.appendChild(builder.div);
    builder.render(viewport).catch(() => {});
    return () => {
      try {
        builder.cancel();
      } catch {
        // The builder may already have been cancelled by a navigation.
      }
      builder.div.remove();
      host.replaceChildren();
    };
  }, [visible, zoom, contentWidth, pageReady]);

  return (
    <div
      className="pdf-page"
      data-page={pageNumber}
      ref={holderRef}
      style={{ width: `${Math.round(zoom * 100)}%`, aspectRatio: `${ratio}` }}
    >
      <canvas ref={canvasRef} />
      <div className="pdf-text-layer-host" ref={textLayerRef} />
      <span className="pdf-page-no">{pageNumber}</span>
    </div>
  );
}

export default function PdfPreview({ src, title }) {
  const [pdf, setPdf] = useState(null);
  const [numPages, setNumPages] = useState(0);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState('');
  const [fallback, setFallback] = useState(false);
  const [panning, setPanning] = useState(false);
  const scrollRef = useRef(null);
  const panRef = useRef(null);
  const scrollTick = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setPdf(null);
    setNumPages(0);
    setPage(1);
    setZoom(1);
    setError('');
    setFallback(false);
    const task = pdfjsLib.getDocument({ url: src, isEvalSupported: false });
    task.promise.then((document) => {
      if (cancelled) {
        document.destroy();
        return;
      }
      setPdf(document);
      setNumPages(document.numPages);
    }).catch((reason) => {
      if (!cancelled) setError(String(reason?.message || reason || 'PDF 加载失败'));
    });
    return () => {
      cancelled = true;
      task.destroy();
    };
  }, [src]);

  const clampPage = useCallback((value) => {
    const next = Math.max(1, Math.min(numPages || 1, Number(value) || 1));
    setPage(next);
    const holder = scrollRef.current?.querySelector(`[data-page="${next}"]`);
    if (holder && scrollRef.current) {
      scrollRef.current.scrollTo({ top: Math.max(0, holder.offsetTop - 10), behavior: 'smooth' });
    }
  }, [numPages]);

  const setZoomSafe = useCallback((value) => {
    setZoom((current) => {
      const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value ?? current));
      return Math.round(next * 100) / 100;
    });
  }, []);

  const onScroll = () => {
    if (scrollTick.current) return;
    scrollTick.current = true;
    window.requestAnimationFrame(() => {
      scrollTick.current = false;
      const root = scrollRef.current;
      if (!root) return;
      const top = root.getBoundingClientRect().top + 12;
      let closest = 1;
      let distance = Infinity;
      root.querySelectorAll('[data-page]').forEach((holder) => {
        const next = Math.abs(holder.getBoundingClientRect().top - top);
        if (next < distance) {
          distance = next;
          closest = Number(holder.dataset.page) || 1;
        }
      });
      setPage((current) => (current === closest ? current : closest));
    });
  };

  const startPan = (event) => {
    if (event.button !== 2) return;
    const root = scrollRef.current;
    if (!root) return;
    event.preventDefault();
    try {
      root.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort; dragging still works while the
      // pointer stays over the viewer.
    }
    panRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: root.scrollLeft,
      top: root.scrollTop,
    };
    setPanning(true);
  };

  const movePan = (event) => {
    const state = panRef.current;
    const root = scrollRef.current;
    if (!state || !root || state.pointerId !== event.pointerId) return;
    event.preventDefault();
    root.scrollLeft = state.left - (event.clientX - state.x);
    root.scrollTop = state.top - (event.clientY - state.y);
  };

  const endPan = (event) => {
    if (!panRef.current || (event?.pointerId != null && event.pointerId !== panRef.current.pointerId)) return;
    panRef.current = null;
    setPanning(false);
    if (event?.currentTarget?.hasPointerCapture?.(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore a pointer that was already released by the OS.
      }
    }
  };

  if (fallback) {
    return (
      <div className="pdf-viewer">
        <div className="pdf-toolbar">
          <span className="pdf-fallback-note">内置查看器不可用，已回退到浏览器 PDF 查看器</span>
          <button className="pdf-tool" type="button" onClick={() => setFallback(false)} title="返回内置查看器">
            <Maximize2 size={13} />
          </button>
        </div>
        <iframe className="preview-frame" src={src} title={title || 'PDF'} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="pdf-viewer">
        <div className="pdf-error">
          <FileWarning size={30} />
          <strong>PDF 加载失败</strong>
          <p>{error}</p>
          <div className="pdf-error-actions">
            <button className="btn secondary" type="button" onClick={() => setFallback(true)}>使用浏览器查看器打开</button>
            <button className="btn secondary" type="button" onClick={() => window.location.reload()}>重试</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`pdf-viewer ${panning ? 'is-panning' : ''}`}>
      <div className="pdf-toolbar">
        <button
          className="pdf-tool"
          type="button"
          title="上一页"
          aria-label="上一页"
          disabled={!numPages || page <= 1}
          onClick={() => clampPage(page - 1)}
        >
          <ChevronLeft size={13} />
        </button>
        <span className="pdf-page-count">{numPages ? `${page} / ${numPages}` : '…'}</span>
        <button
          className="pdf-tool"
          type="button"
          title="下一页"
          aria-label="下一页"
          disabled={!numPages || page >= numPages}
          onClick={() => clampPage(page + 1)}
        >
          <ChevronRight size={13} />
        </button>
        <span className="pdf-toolbar-sep" />
        <button
          className="pdf-tool"
          type="button"
          title="缩小"
          aria-label="缩小"
          disabled={zoom <= MIN_ZOOM}
          onClick={() => setZoomSafe(zoom - 0.15)}
        >
          <Minus size={13} />
        </button>
        <span className="pdf-zoom">{Math.round(zoom * 100)}%</span>
        <button
          className="pdf-tool"
          type="button"
          title="放大"
          aria-label="放大"
          disabled={zoom >= MAX_ZOOM}
          onClick={() => setZoomSafe(zoom + 0.15)}
        >
          <Plus size={13} />
        </button>
        <button
          className="pdf-tool"
          type="button"
          title="适应宽度"
          aria-label="适应宽度"
          onClick={() => setZoomSafe(1)}
        >
          <Maximize2 size={13} />
        </button>
        <span className="pdf-pan-hint">左键选字 · 右键拖动</span>
      </div>
      <div
        className="pdf-scroll"
        ref={scrollRef}
        onScroll={onScroll}
        onPointerDown={startPan}
        onPointerMove={movePan}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        onLostPointerCapture={endPan}
        onContextMenu={(event) => event.preventDefault()}
        onAuxClick={(event) => event.preventDefault()}
        onDragStart={(event) => event.preventDefault()}
      >
        {!pdf ? (
          <div className="pdf-loading">正在加载 PDF…</div>
        ) : (
          <div className="pdf-pages">
            {Array.from({ length: numPages }, (_, index) => (
              <PdfPage
                key={index + 1}
                pdf={pdf}
                pageNumber={index + 1}
                zoom={zoom}
                scrollRef={scrollRef}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
