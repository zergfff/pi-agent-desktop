import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, FileText } from 'lucide-react';

export default function DeckPreview({ slides = [], slideCount = 0, truncated = false }) {
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [slides]);
  const slide = slides[active];
  if (!slide) return <div className="sheet-empty">这个演示文稿没有可预览的幻灯片。</div>;

  return (
    <div className="deck-preview">
      <div className="deck-main">
        <div className="deck-slide">
          <div className="deck-slide-number">{active + 1}</div>
          <h2>{slide.title}</h2>
          <div className="deck-slide-body">
            {(slide.body || '').split('\n').filter(Boolean).map((line, index) => (
              <p key={index}>{line}</p>
            ))}
            {!slide.body ? <p className="deck-empty-line">（本页只有标题或图片）</p> : null}
          </div>
        </div>
        <div className="deck-nav">
          <button onClick={() => setActive((value) => Math.max(0, value - 1))} disabled={active === 0}>
            <ChevronLeft size={13} /> 上一页
          </button>
          <span>{active + 1} / {slideCount || slides.length}</span>
          <button onClick={() => setActive((value) => Math.min(slides.length - 1, value + 1))} disabled={active >= slides.length - 1}>
            下一页 <ChevronRight size={13} />
          </button>
        </div>
        {truncated ? <div className="deck-note">仅显示前 {slides.length} 页（共 {slideCount} 页）</div> : null}
      </div>
      <div className="deck-list">
        {slides.map((item, index) => (
          <button
            key={item.index || index}
            className={`deck-thumb ${index === active ? 'active' : ''}`}
            onClick={() => setActive(index)}
            title={item.title}
          >
            <span className="deck-thumb-index">{item.index || index + 1}</span>
            <span className="deck-thumb-text">
              <strong>{item.title}</strong>
              {item.body ? <small>{item.body.split('\n')[0]}</small> : null}
            </span>
            <FileText size={11} />
          </button>
        ))}
      </div>
    </div>
  );
}
