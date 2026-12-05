import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, AlertTriangle, ArrowDown, ChevronDown, ChevronUp, Quote, Search, X } from 'lucide-react';
import { useStore } from '../store';
import Message from './Message';
import Composer from './Composer';
import TimelineRail from './TimelineRail';

const WORDMARK = 'PI AGENT';

export default function ChatView() {
  const messages = useStore((s) => s.messages);
  const status = useStore((s) => s.status);
  const error = useStore((s) => s.error);
  const endRef = useRef(null);
  const scroller = useRef(null);
  const columnRef = useRef(null);
  const [atBottom, setAtBottom] = useState(true);
  const [belowCount, setBelowCount] = useState(0);
  const [quoteAction, setQuoteAction] = useState(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findIndex, setFindIndex] = useState(0);
  const findRef = useRef(null);
  const hasTimeline = messages.some((message) => message.role === 'user');

  const findHits = useMemo(() => {
    const query = findQuery.trim().toLowerCase();
    if (!query) return [];
    return messages.filter((message) => (message.blocks || [])
      .filter((block) => block.type === 'text')
      .some((block) => String(block.text || '').toLowerCase().includes(query)));
  }, [findQuery, messages]);

  useEffect(() => {
    setFindIndex(0);
  }, [findQuery]);

  useEffect(() => {
    if (!findOpen) return;
    setFindIndex((current) => Math.min(current, Math.max(0, findHits.length - 1)));
  }, [findOpen, findHits.length]);

  const openFind = () => {
    setFindOpen(true);
    requestAnimationFrame(() => {
      findRef.current?.focus();
      findRef.current?.select();
    });
  };

  const goFind = (delta) => {
    if (!findHits.length) return;
    const next = (findIndex + delta + findHits.length) % findHits.length;
    setFindIndex(next);
    const node = scroller.current?.querySelector(`[data-message-id="${findHits[next].id}"]`);
    node?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        if (document.querySelector('.browser-panel')) return;
        event.preventDefault();
        openFind();
      } else if (event.key === 'Escape' && findOpen) {
        setFindOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [findOpen]);

  useEffect(() => {
    let frame = 0;
    const onMouseUp = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        const selection = window.getSelection();
        const text = selection?.toString().trim();
        if (!text || text.length < 2) {
          setQuoteAction(null);
          return;
        }
        const anchor = selection.anchorNode?.nodeType === Node.TEXT_NODE
          ? selection.anchorNode.parentElement
          : selection.anchorNode;
        if (!anchor?.closest?.('.msg-assistant')) {
          setQuoteAction(null);
          return;
        }
        const range = selection.getRangeAt(0);
        const rect = range.getBoundingClientRect();
        if (!rect || (!rect.width && !rect.height)) {
          setQuoteAction(null);
          return;
        }
        const x = Math.max(8, Math.min(window.innerWidth - 172, rect.left + rect.width / 2 - 72));
        const y = rect.top > 48 ? rect.top - 32 : Math.min(window.innerHeight - 40, rect.bottom + 8);
        setQuoteAction({ text: text.slice(0, 6000), x, y });
      });
    };
    const onSelectionChange = () => {
      const selection = window.getSelection();
      if (!selection?.toString().trim()) setQuoteAction(null);
    };
    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    let frame = 0;
    const update = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
        const nextAtBottom = distance <= 48;
        let count = 0;
        if (!nextAtBottom) {
          const bottom = el.getBoundingClientRect().bottom;
          el.querySelectorAll('[data-message-id]').forEach((node) => {
            if (node.getBoundingClientRect().top >= bottom - 12) count += 1;
          });
        }
        setAtBottom((previous) => (previous === nextAtBottom ? previous : nextAtBottom));
        setBelowCount((previous) => (previous === count ? previous : count));
      });
    };
    const observer = new ResizeObserver(update);
    if (columnRef.current) observer.observe(columnRef.current);
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  const jumpToLatest = () => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setAtBottom(true);
    setBelowCount(0);
  };

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 180;
    if (nearBottom || messages.length < 3) {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, status]);

  return (
    <main className={`chat ${hasTimeline ? 'has-timeline' : ''}`}>
      <button
        type="button"
        className={`chat-find-toggle ${findOpen ? 'active' : ''}`}
        title="对话内搜索 (Ctrl+F)"
        aria-label="对话内搜索"
        onClick={() => (findOpen ? setFindOpen(false) : openFind())}
      >
        <Search size={13} />
      </button>
      {findOpen ? (
        <div className="chat-findbar">
          <Search size={12} />
          <input
            ref={findRef}
            value={findQuery}
            onChange={(event) => setFindQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                goFind(event.shiftKey ? -1 : 1);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                setFindOpen(false);
              }
            }}
            placeholder="在对话中查找…"
            spellCheck={false}
          />
          <span className="chat-find-count">
            {findQuery.trim() ? (findHits.length ? `${findIndex + 1}/${findHits.length}` : '0/0') : ''}
          </span>
          <button type="button" title="上一个" disabled={!findHits.length} onClick={() => goFind(-1)}><ChevronUp size={12} /></button>
          <button type="button" title="下一个" disabled={!findHits.length} onClick={() => goFind(1)}><ChevronDown size={12} /></button>
          <button type="button" title="关闭" onClick={() => setFindOpen(false)}><X size={12} /></button>
        </div>
      ) : null}
      {error ? (
        <div className="error-banner">
          <AlertTriangle size={14} />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="chat-scroll-wrap">
        <div className="message-scroller" ref={scroller}>
          <div className="message-column" ref={columnRef}>
            {messages.length === 0 ? (
              <div className="intro">
                <p
                  className="wordmark fit-text"
                  aria-label={WORDMARK}
                  style={{ '--fit-min': '2.75rem', '--fit-max': '7rem', width: 'calc(100% - 1rem)' }}
                >
                  <span><span>{WORDMARK}</span></span>
                  <span aria-hidden="true">{WORDMARK}</span>
                </p>
                <p className="intro-body">把 bug、分支、计划或一个粗糙的想法交给它。<br />它会先读仓库，再把下一步变成具体动作。</p>
              </div>
            ) : (
              messages.map((message) => <Message key={message.id} message={message} />)
            )}
            {status === 'running' ? (
              <div className="run-status">
                <Loader2 size={12} className="spin" />
                正在运行
              </div>
            ) : null}
            <div ref={endRef} />
          </div>
        </div>
        <TimelineRail messages={messages} scrollerRef={scroller} />
        {!atBottom ? (
          <button className="jump-latest" onClick={jumpToLatest} title="回到最新位置">
            <ArrowDown size={12} />
            {belowCount > 0 ? `${belowCount} 条消息` : '回到最新'}
          </button>
        ) : null}
      </div>

      {quoteAction ? (
        <button
          type="button"
          className="quote-action"
          style={{ left: quoteAction.x, top: quoteAction.y }}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            window.dispatchEvent(new CustomEvent('pi:quote', { detail: quoteAction.text }));
            setQuoteAction(null);
            window.getSelection()?.removeAllRanges();
          }}
          title="把选中的内容引用到输入框"
        >
          <Quote size={11} /> 引用到对话
        </button>
      ) : null}

      <Composer />
    </main>
  );
}
