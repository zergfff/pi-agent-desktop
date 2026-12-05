import { useEffect, useRef, useState } from 'react';
import { Loader2, AlertCircle } from 'lucide-react';

let viewerPromise = null;
function loadViewer() {
  if (window.GraphViewer) return Promise.resolve(window.GraphViewer);
  if (!viewerPromise) {
    viewerPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-drawio-viewer]');
      if (existing) {
        existing.addEventListener('load', () => resolve(window.GraphViewer), { once: true });
        existing.addEventListener('error', reject, { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = '/drawio-viewer.js';
      script.async = true;
      script.dataset.drawioViewer = '1';
      script.onload = () => resolve(window.GraphViewer);
      script.onerror = () => reject(new Error('draw.io 预览组件加载失败'));
      document.head.appendChild(script);
    }).catch((err) => {
      viewerPromise = null;
      throw err;
    });
  }
  return viewerPromise;
}

export default function DrawioPreview({ xml, title }) {
  const hostRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const host = hostRef.current;
    if (!host) return undefined;
    setLoading(true);
    setError('');
    host.innerHTML = '';

    const config = {
      xml,
      toolbar: 'zoom pages',
      border: 8,
      resize: true,
      'auto-fit': true,
      center: true,
      nav: true,
      highlight: '#4f8cff',
      'dark-mode': 'auto',
      lightbox: false,
    };
    host.setAttribute('data-mxgraph', JSON.stringify(config));

    loadViewer()
      .then((GraphViewer) => {
        if (cancelled) return;
        if (!GraphViewer?.createViewerForElement) throw new Error('draw.io 预览组件未就绪');
        GraphViewer.createViewerForElement(host, () => {
          if (!cancelled) setLoading(false);
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setError(String(err?.message || err));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (host) {
        host.removeAttribute('data-mxgraph');
        host.innerHTML = '';
      }
    };
  }, [xml]);

  return (
    <div className="drawio-preview">
      <div className="drawio-toolbar">
        <div className="drawio-title" title={title}>{title}</div>
        <span className="drawio-hint">滚轮缩放 · 拖动平移</span>
      </div>
      <div className="drawio-stage">
        {loading ? <div className="drawio-state"><Loader2 size={17} className="spin" /> 正在渲染 draw.io 图表…</div> : null}
        {error ? <div className="drawio-state error"><AlertCircle size={16} /> {error}</div> : null}
        <div ref={hostRef} className="drawio-canvas" />
      </div>
    </div>
  );
}
