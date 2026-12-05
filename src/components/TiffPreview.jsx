import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';

export default function TiffPreview({ src, title }) {
  const canvasRef = useRef(null);
  const framesRef = useRef([]);
  const bufferRef = useRef(null);
  const utifRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setPage(0);
    framesRef.current = [];
    bufferRef.current = null;

    (async () => {
      try {
        const response = await fetch(src);
        if (!response.ok) throw new Error(`读取 TIFF 失败（HTTP ${response.status}）`);
        const buffer = await response.arrayBuffer();
        if (cancelled) return;
        const mod = await import('utif');
        const UTIF = mod.default || mod;
        const ifds = UTIF.decode(buffer);
        for (const ifd of ifds) {
          try { UTIF.decodeImage(buffer, ifd); } catch {}
        }
        const frames = ifds.filter((ifd) => ifd.width && ifd.height && ifd.data);
        if (!frames.length) throw new Error('TIFF 中没有可显示的图像页面');
        bufferRef.current = buffer;
        utifRef.current = UTIF;
        framesRef.current = frames;
        if (!cancelled) {
          setPage(0);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(String(err?.message || err));
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      framesRef.current = [];
      bufferRef.current = null;
    };
  }, [src]);

  useEffect(() => {
    if (loading || error) return;
    const frame = framesRef.current[page];
    const canvas = canvasRef.current;
    if (!frame || !canvas || !utifRef.current) return;
    try {
      const rgba = utifRef.current.toRGBA8(frame);
      canvas.width = frame.width;
      canvas.height = frame.height;
      canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), frame.width, frame.height), 0, 0);
    } catch (err) {
      setError(String(err?.message || err));
    }
  }, [page, loading, error]);

  const total = framesRef.current.length;
  const go = (delta) => {
    const next = Math.min(total - 1, Math.max(0, page + delta));
    if (next !== page) setPage(next);
  };

  return (
    <div className="tiff-preview">
      <div className="tiff-toolbar">
        <div className="tiff-title" title={title}>{title}</div>
        <div className="tiff-actions">
          <button className="preview-btn" title="上一页" onClick={() => go(-1)} disabled={page <= 0}><ChevronLeft size={15} /></button>
          <span className="tiff-page">{total ? `${page + 1} / ${total}` : '—'}</span>
          <button className="preview-btn" title="下一页" onClick={() => go(1)} disabled={page >= total - 1}><ChevronRight size={15} /></button>
        </div>
      </div>
      <div className="tiff-stage">
        {loading ? <div className="epub-state"><Loader2 size={18} className="spin" /> 正在解析 TIFF…</div> : null}
        {error ? <div className="epub-state error">{error}</div> : null}
        <canvas ref={canvasRef} className="tiff-canvas" />
      </div>
    </div>
  );
}
