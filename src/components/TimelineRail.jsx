import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const PITCH = 7;
const BASE_WIDTH = 8;
const MAX_WIDTH = 16;
const MAX_RAIL_HEIGHT = 320;

function previewOf(message) {
  const blocks = Array.isArray(message.blocks) ? message.blocks : [];
  const raw = blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text || '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const marker = raw.search(/(\[网页正文[：:]|---\s*Attached Context\s*---|\[附件上下文\])/i);
  const text = marker >= 0 ? raw.slice(0, marker).trim() : raw;
  const hasImage = blocks.some((block) => block.type === 'image');
  if (text) return text.length > 140 ? `${text.slice(0, 139).trimEnd()}…` : text;
  return hasImage ? '[图片]' : '';
}

function curve(distance) {
  return Math.abs(distance) > 3 ? 0 : Math.exp(-(distance ** 2) / 1.35);
}

export default function TimelineRail({ messages, scrollerRef }) {
  const railRef = useRef(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hoverIndex, setHoverIndex] = useState(null);
  const [tip, setTip] = useState(null);

  const entries = useMemo(
    () => messages
      .filter((message) => message.role === 'user')
      .map((message) => ({ id: message.id, preview: previewOf(message) }))
      .filter((entry) => entry.preview),
    [messages],
  );

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !entries.length) return undefined;

    let frame = 0;
    const compute = () => {
      frame = 0;
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 48) {
        setActiveIndex(entries.length - 1);
        return;
      }
      const viewportTop = scroller.getBoundingClientRect().top;
      let next = 0;
      entries.forEach((entry, index) => {
        const node = scroller.querySelector(`[data-message-id="${CSS.escape(entry.id)}"]`);
        if (!node) return;
        const offset = node.getBoundingClientRect().top - viewportTop + scroller.scrollTop;
        if (offset <= scroller.scrollTop + 12) next = index;
      });
      setActiveIndex((current) => (current === next ? current : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(compute);
    };

    const observer = new ResizeObserver(schedule);
    observer.observe(scroller);
    const column = scroller.querySelector('.message-column');
    if (column) observer.observe(column);
    scroller.addEventListener('scroll', schedule, { passive: true });
    schedule();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      scroller.removeEventListener('scroll', schedule);
    };
  }, [entries, scrollerRef]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || !entries.length) return;
    const top = activeIndex * PITCH;
    const height = rail.clientHeight;
    if (top < rail.scrollTop || top + PITCH > rail.scrollTop + height) {
      rail.scrollTop = Math.max(0, top - height / 2);
    }
  }, [activeIndex, entries.length]);

  useEffect(() => {
    setHoverIndex(null);
    setTip(null);
  }, [entries.length]);

  if (!entries.length) return null;

  const jump = (entry) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const node = scroller.querySelector(`[data-message-id="${CSS.escape(entry.id)}"]`);
    if (!node) return;
    const top = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8;
    setTip(null);
    scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  };

  const showTip = (event, entry) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setTip({ text: entry.preview, x: rect.left - 8, y: rect.top + rect.height / 2 });
  };

  const railHeight = Math.min(entries.length * PITCH, MAX_RAIL_HEIGHT);

  return (
    <>
      <nav className="timeline-rail" aria-label="对话时间轴" style={{ height: railHeight }} ref={railRef} onScroll={() => setTip(null)}>
        <div className="timeline-track" style={{ height: entries.length * PITCH }}>
          {entries.map((entry, index) => {
            const focus = Math.max(curve(index - activeIndex), hoverIndex === null ? 0 : curve(index - hoverIndex));
            const width = index === activeIndex ? MAX_WIDTH : BASE_WIDTH + (MAX_WIDTH - BASE_WIDTH) * focus;
            return (
              <button
                key={entry.id}
                type="button"
                className={`timeline-tick ${index === activeIndex ? 'active' : ''}`}
                style={{ top: index * PITCH }}
                aria-label={entry.preview}
                aria-current={index === activeIndex ? 'location' : undefined}
                onMouseEnter={(event) => {
                  setHoverIndex(index);
                  showTip(event, entry);
                }}
                onMouseLeave={() => {
                  setHoverIndex(null);
                  setTip(null);
                }}
                onFocus={(event) => {
                  setHoverIndex(index);
                  showTip(event, entry);
                }}
                onBlur={() => {
                  setHoverIndex(null);
                  setTip(null);
                }}
                onClick={() => jump(entry)}
              >
                <span className="timeline-bar" style={{ width }} />
              </button>
            );
          })}
        </div>
      </nav>
      {tip ? createPortal(
        <div className="timeline-tooltip" style={{ left: tip.x, top: tip.y }}>
          {tip.text}
        </div>,
        document.body,
      ) : null}
    </>
  );
}
