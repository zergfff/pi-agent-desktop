import { useState } from 'react';
import {
  FileText,
  Pencil,
  Terminal,
  FilePlus2,
  Search,
  Users,
  ChevronDown,
  Check,
  AlertTriangle,
  Loader2,
  Volume2,
  Square,
} from 'lucide-react';
import Markdown from './Markdown';

const toolIcon = (name = '') => {
  const n = name.toLowerCase();
  if (n === 'subagent') return Users;
  if (n.includes('bash') || n.includes('shell') || n.includes('terminal') || n.includes('powershell')) return Terminal;
  if (n.includes('write') || n.includes('create')) return FilePlus2;
  if (n.includes('edit') || n.includes('replace')) return Pencil;
  if (n.includes('read') || n.includes('view')) return FileText;
  return Search;
};

function ToolCard({ block }) {
  const [open, setOpen] = useState(false);
  const Icon = toolIcon(block.name);
  const running = block.status === 'running';
  const error = block.status === 'error';
  const summary = (() => {
    if (!block.args || typeof block.args !== 'object') return '';
    if (block.name === 'subagent') {
      if (block.args.agent) return `${block.args.agent} · ${block.args.task || ''}`;
      if (Array.isArray(block.args.tasks)) return `${block.args.tasks.length} 个子任务并行`;
      if (Array.isArray(block.args.chain)) return `${block.args.chain.length} 步链式委派`;
    }
    return block.args.path || block.args.command || block.args.query || block.args.pattern || '';
  })();
  const toolLabel = block.name === 'subagent' ? '子代理' : (block.name || 'tool');
  const label = running ? `正在运行 ${toolLabel}` : `已运行 ${toolLabel}`;
  return (
    <div className={`tool-card ${running ? 'is-running' : ''} ${error ? 'is-error' : ''}`}>
      <div className="tool-head">
        <button className="tool-head-main" onClick={() => setOpen((v) => !v)}>
          <Icon size={13} strokeWidth={1.6} className="tool-icon" />
          <span className="tool-name">{label}</span>
          {summary ? <span className="tool-summary">{String(summary).slice(0, 120)}</span> : null}
          {block.durationMs ? <span className="tool-duration">{Math.round(block.durationMs)}ms</span> : null}
          <span className="tool-state">
            {running ? <Loader2 size={12} className="spin" /> : error ? <AlertTriangle size={12} /> : <Check size={12} />}
          </span>
          <ChevronDown size={13} className={`tool-chevron ${open ? 'open' : ''}`} />
        </button>
      </div>
      {!open && block.name === 'subagent' && block.output ? (
        <div className="tool-result-preview">{String(block.output).replace(/\s+/g, ' ').slice(0, 320)}</div>
      ) : null}
      {open ? (
        <div className="tool-body">
          {block.args ? (
            <pre>{typeof block.args === 'string' ? block.args : JSON.stringify(block.args, null, 2)}</pre>
          ) : null}
          {block.output ? (
            <>
              <div className="tool-divider" />
              <pre>{block.output}</pre>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Thinking({ text }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="thinking">
      <button className="thinking-head" onClick={() => setOpen((v) => !v)}>
        思考了片刻
        <ChevronDown size={13} className={open ? 'open' : ''} />
      </button>
      {open ? <div className="thinking-body">{text}</div> : null}
    </div>
  );
}

const ATTACHED_CONTEXT_RE = /(\[网页正文[：:]|---\s*Attached Context\s*---|\[附件上下文\])/i;

function formatCount(value) {
  return Number(value || 0).toLocaleString('zh-CN');
}

function UserText({ text }) {
  const [expanded, setExpanded] = useState(false);
  const raw = String(text || '');
  const marker = ATTACHED_CONTEXT_RE.exec(raw);
  const splitAt = marker ? marker.index : -1;
  const main = splitAt >= 0 ? raw.slice(0, splitAt).trim() : raw;
  const attached = splitAt >= 0 ? raw.slice(splitAt).trim() : '';
  const longMain = main.length > 800;
  const folded = splitAt >= 0 || raw.length > 800;
  const collapsedMain = longMain ? `${main.slice(0, 800).trimEnd()}…` : main;

  if (!folded) return <Markdown text={raw} />;

  return (
    <div className="msg-user-collapsible">
      {main ? <Markdown text={expanded || !longMain ? main : collapsedMain} /> : null}
      {splitAt >= 0 && !main ? (
        <div className="msg-user-fold-note">已附带网页正文，默认折叠以保持历史清爽。</div>
      ) : null}
      {expanded && attached ? (
        <div className="msg-user-attachment">
          <Markdown text={attached} />
        </div>
      ) : null}
      <button
        type="button"
        className={`msg-user-fold ${expanded ? 'open' : ''}`}
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <ChevronDown size={12} />
        {expanded
          ? (splitAt >= 0 ? '收起附件上下文' : '收起全文')
          : splitAt >= 0
            ? `展开网页上下文 · ${formatCount(attached.length)} 字符`
            : `展开全文 · ${formatCount(raw.length)} 字符`}
      </button>
    </div>
  );
}

export default function Message({ message }) {
  const [speaking, setSpeaking] = useState(false);
  const speechText = (message.blocks || [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text || '')
    .join('\n\n')
    .trim();

  const toggleSpeech = () => {
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window) || !speechText) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(speechText.slice(0, 20000));
    utterance.lang = 'zh-CN';
    utterance.rate = 1;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    setSpeaking(true);
  };

  if (message.role === 'user') {
    return (
      <div className="msg-user-card" data-message-id={message.id}>
        {(message.blocks || []).map((block, index) => {
          if (block.type === 'image' && block.data) {
            return (
              <img
                key={`img-${index}`}
                className="user-image"
                src={`data:${block.mimeType || 'image/png'};base64,${block.data}`}
                alt={block.name || '附件图片'}
              />
            );
          }
          if (block.type === 'text') return <UserText key={index} text={block.text || ''} />;
          return null;
        })}
      </div>
    );
  }
  return (
    <div className="msg-assistant" data-message-id={message.id}>
      {(message.blocks || []).map((block, index) => {
        if (block.type === 'text') return <Markdown key={index} text={block.text} />;
        if (block.type === 'thinking') return <Thinking key={index} text={block.text} />;
        if (block.type === 'tool') return <ToolCard key={block.callId || index} block={block} />;
        return null;
      })}
      {message.streaming ? <span className="stream-caret" /> : null}
      {!message.streaming && speechText ? (
        <button className={`msg-speak ${speaking ? 'active' : ''}`} onClick={toggleSpeech} title={speaking ? '停止朗读' : '朗读这条回复'}>
          {speaking ? <Square size={10} fill="currentColor" /> : <Volume2 size={12} />}
          {speaking ? '停止' : '朗读'}
        </button>
      ) : null}
    </div>
  );
}
