import { CornerUpRight, Layers3, Pencil, X } from 'lucide-react';

export default function QueuedMessages({ items, busy, onSteer, onRemove, onEdit }) {
  if (!items.length) return null;
  return (
    <div className="queued-panel" role="list" aria-label="排队消息">
      <div className="queued-head">
        <Layers3 size={13} />
        <span>{items.length} 条排队</span>
      </div>
      {items.map((item, index) => (
        <div className="queued-row" role="listitem" key={item.id}>
          <span className="queued-index">{index + 1}</span>
          <span className="queued-text" title={item.text}>{item.text || '图片消息'}</span>
          <button
            className="queued-action"
            onClick={() => onSteer(item.id)}
            disabled={!busy}
            title="引导 — 立即修正当前回合"
          >
            <CornerUpRight size={12} /> 引导
          </button>
          <button className="queued-remove" onClick={() => onEdit(item.id)} title="编辑">
            <Pencil size={12} />
          </button>
          <button className="queued-remove" onClick={() => onRemove(item.id)} title="删除">
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
