import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Command, Download, FolderGit2, MessageSquare, Package, Search, Settings, Wrench, GitCompare, Clock, Plus, Columns3 } from 'lucide-react';

const PAGE_ICONS = {
  projects: FolderGit2,
  kanban: Columns3,
  capabilities: Wrench,
  messaging: MessageSquare,
  artifacts: Package,
  work: GitCompare,
  cron: Clock,
};

export default function SearchDialog({ open, sessions, onClose, onSelectSession, onAction }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setIndex(0);
    const timer = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(timer);
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pages = [
      { id: 'page:projects', group: '页面', label: '项目', icon: PAGE_ICONS.projects, run: () => onAction({ type: 'view', view: 'projects' }) },
      { id: 'page:kanban', group: '页面', label: '看板', icon: PAGE_ICONS.kanban, run: () => onAction({ type: 'view', view: 'kanban' }) },
      { id: 'page:capabilities', group: '页面', label: '技能与工具', icon: PAGE_ICONS.capabilities, run: () => onAction({ type: 'view', view: 'capabilities' }) },
      { id: 'page:messaging', group: '页面', label: '消息平台', icon: PAGE_ICONS.messaging, run: () => onAction({ type: 'view', view: 'messaging' }) },
      { id: 'page:artifacts', group: '页面', label: '产物', icon: PAGE_ICONS.artifacts, run: () => onAction({ type: 'view', view: 'artifacts' }) },
      { id: 'page:work', group: '页面', label: '工作区', icon: PAGE_ICONS.work, run: () => onAction({ type: 'view', view: 'work' }) },
      { id: 'page:cron', group: '页面', label: '定时任务', icon: PAGE_ICONS.cron, run: () => onAction({ type: 'view', view: 'cron' }) },
    ];
    const actions = [
      { id: 'action:new', group: '操作', label: '新建会话', hint: 'Ctrl N', icon: Plus, run: () => onAction({ type: 'new' }) },
      { id: 'action:settings', group: '操作', label: '打开设置', hint: 'Ctrl ,', icon: Settings, run: () => onAction({ type: 'settings' }) },
      { id: 'action:workspace', group: '操作', label: '切换工作区', icon: FolderGit2, run: () => onAction({ type: 'workspace' }) },
      { id: 'action:import', group: '操作', label: '导入 Pi 会话', icon: Download, run: () => onAction({ type: 'import' }) },
      { id: 'action:right', group: '操作', label: '切换右侧栏', icon: Command, run: () => onAction({ type: 'toggle-right' }) },
      { id: 'action:restart', group: '操作', label: '重启 pi', icon: Command, run: () => onAction({ type: 'restart' }) },
    ];
    const sessionRows = (sessions || [])
      .filter((s) => !s.archived && (!q || (s.title || '').toLowerCase().includes(q)))
      .slice(0, 8)
      .map((s) => ({ id: `session:${s.id}`, group: '会话', label: s.title || '新任务', hint: s.pinned ? '已置顶' : '', run: () => onSelectSession(s.id) }));
    const all = [...sessionRows, ...actions, ...pages];
    return q ? all.filter((item) => item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q)) : all;
  }, [query, sessions, onAction, onSelectSession]);

  useEffect(() => { setIndex(0); }, [query]);

  if (!open) return null;

  const run = (item) => {
    item.run();
    onClose();
  };

  return (
    <div className="search-mask" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="search-dialog" role="dialog" aria-label="搜索与命令">
        <div className="search-input-wrap">
          <Search size={15} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setIndex((current) => Math.min(results.length - 1, current + 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setIndex((current) => Math.max(0, current - 1));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                if (results[index]) run(results[index]);
              } else if (event.key === 'Escape') {
                onClose();
              }
            }}
            placeholder="搜索会话、页面或执行命令…"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="search-results">
          {results.map((item, itemIndex) => {
            const Icon = item.icon || ArrowRight;
            return (
              <button
                key={item.id}
                className={`search-row ${itemIndex === index ? 'active' : ''}`}
                onMouseEnter={() => setIndex(itemIndex)}
                onClick={() => run(item)}
              >
                <span className="search-row-icon"><Icon size={14} /></span>
                <span className="search-row-label">{item.label}</span>
                <span className="search-row-group">{item.group}</span>
                {item.hint ? <span className="search-row-hint">{item.hint}</span> : null}
              </button>
            );
          })}
          {!results.length ? <div className="search-empty">没有匹配项</div> : null}
        </div>
      </div>
    </div>
  );
}
