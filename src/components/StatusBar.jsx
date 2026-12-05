import { useEffect, useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { useStore } from '../store';

function compact(n) {
  if (!n && n !== 0) return '—';
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

const ITEMS = [
  { id: 'context', label: '上下文用量' },
  { id: 'percent', label: '上下文百分比' },
  { id: 'status', label: '运行状态' },
  { id: 'rate', label: '吞吐率' },
  { id: 'version', label: '版本号' },
];

export default function StatusBar() {
  const context = useStore((s) => s.context);
  const status = useStore((s) => s.status);
  const extensionStatus = useStore((s) => s.extensionStatus);
  const extText = Object.values(extensionStatus || {})[0];
  const rate = useStore((s) => s.rate);
  const hidden = useStore((s) => s.statusbarHidden);
  const toggleItem = useStore((s) => s.toggleStatusbarItem);
  const reset = useStore((s) => s.resetStatusbar);
  const setStatusbarMenuOpen = useStore((s) => s.setStatusbarMenuOpen);
  const browserOpen = useStore((s) => s.browserOpen);
  const rightOpen = useStore((s) => s.rightOpen);
  const rightWidth = useStore((s) => s.rightWidth);
  const [menu, setMenu] = useState(null);
  const MENU_WIDTH = 218;

  const tokens = context?.tokens ?? 0;
  const windowSize = context?.window ?? 0;
  const percent = context?.percent ?? (windowSize ? (tokens / windowSize) * 100 : 0);
  const width = Math.max(0, Math.min(100, percent));
  const show = (id) => !hidden.includes(id);

  useEffect(() => {
    if (!menu) {
      setStatusbarMenuOpen(false);
      return undefined;
    }
    setStatusbarMenuOpen(true);
    const close = () => setMenu(null);
    const key = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', key);
      setStatusbarMenuOpen(false);
    };
  }, [menu, setStatusbarMenuOpen]);

  return (
    <footer
      className="statusbar"
      onContextMenu={(e) => {
        e.preventDefault();
        setStatusbarMenuOpen(true);
        let x = e.clientX;
        if (browserOpen && rightOpen) {
          const nativeLeft = window.innerWidth - (rightWidth || 248);
          x = Math.min(x, nativeLeft - MENU_WIDTH - 8);
        }
        x = Math.max(8, Math.min(x, window.innerWidth - MENU_WIDTH - 8));
        setMenu({ x, y: window.innerHeight - 8 });
      }}
      title="右键设置状态栏"
    >
      {show('context') ? (
        <>
          <span className="sb-status-text">{context ? `${compact(tokens)}/${compact(windowSize)}` : '—'}</span>
          <div className="ctx-bar"><span style={{ width: `${width}%` }} /></div>
        </>
      ) : null}
      {show('percent') ? <span>{Math.round(percent)}%</span> : null}
      {show('context') || show('percent') ? <span className="sb-sep" /> : null}
      {show('status') ? <span>{extText || (status === 'running' ? '生成中' : status === 'error' ? '异常' : '就绪')}</span> : null}
      {show('status') && show('rate') ? <span className="sb-sep" /> : null}
      {show('rate') ? <span>{rate ? `${rate} t/s` : '0 t/s'}</span> : null}
      {show('version') ? <span className="sb-version">v0.1.0</span> : null}

      {menu ? (
        <div
          className="statusbar-menu"
          style={{ left: menu.x, bottom: '22px' }}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="menu-head">状态栏项目</div>
          {ITEMS.map((item) => (
            <button key={item.id} className="menu-row" onClick={() => { toggleItem(item.id); setMenu(null); }}>
              <span className={`menu-check ${show(item.id) ? 'on' : ''}`}>{show(item.id) ? <Check size={11} /> : null}</span>
              {item.label}
            </button>
          ))}
          <div className="menu-divider" />
          <button className="menu-row" onClick={() => { reset(); setMenu(null); }}><RotateCcw size={12} /> 重置状态栏</button>
        </div>
      ) : null}
    </footer>
  );
}
