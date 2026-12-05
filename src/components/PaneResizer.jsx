import { useStore } from '../store';

const LIMITS = {
  left: [190, 420, 237],
  right: [220, 520, 248],
};

export default function PaneResizer({ side }) {
  const width = useStore((s) => (side === 'left' ? s.leftWidth : s.rightWidth));
  const setWidth = useStore((s) => (side === 'left' ? s.setLeftWidth : s.setRightWidth));
  const [min, max, fallback] = LIMITS[side];

  const onPointerDown = (event) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = width;
    document.body.classList.add('pane-resizing');

    const onMove = (moveEvent) => {
      const delta = side === 'left' ? moveEvent.clientX - startX : startX - moveEvent.clientX;
      setWidth(Math.min(max, Math.max(min, startWidth + delta)));
    };
    const onUp = () => {
      document.body.classList.remove('pane-resizing');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  };

  return (
    <div
      className={`pane-resizer ${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === 'left' ? '调整左侧栏宽度' : '调整右侧栏宽度'}
      title="拖动调整宽度，双击恢复默认"
      onPointerDown={onPointerDown}
      onDoubleClick={() => setWidth(fallback)}
    />
  );
}
