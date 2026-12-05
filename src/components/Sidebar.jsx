import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus,
  Search,
  Wrench,
  MessageSquare,
  Package,
  Clock,
  GitCompare,
  FolderGit2,
  GitBranch,
  Columns3,
  PanelLeft,
  FolderOpen,
  SlidersHorizontal,
  Check,
  Pin,
  PinOff,
  MoreHorizontal,
  Pencil,
  Info,
  Trash2,
  Archive,
  ChevronDown,
} from 'lucide-react';
import { useStore } from '../store';
import { request } from '../rpc';

function relative(ts) {
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} 时`;
  const d = Math.floor(h / 24);
  if (d === 1) return '昨天';
  if (d < 7) return `${d} 天`;
  return new Date(ts).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

function groupSessions(sessions) {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86400000;
  const startWeek = startToday - 6 * 86400000;
  const groups = [
    { label: '今天', items: [] },
    { label: '昨天', items: [] },
    { label: '本周', items: [] },
    { label: '更早', items: [] },
  ];
  for (const s of sessions) {
    if (s.updatedAt >= startToday) groups[0].items.push(s);
    else if (s.updatedAt >= startYesterday) groups[1].items.push(s);
    else if (s.updatedAt >= startWeek) groups[2].items.push(s);
    else groups[3].items.push(s);
  }
  return groups.filter((g) => g.items.length);
}

function SessionRow({ session, active, hasDraft, onSelect, onDelete, onArchive, onFork }) {
  const [menu, setMenu] = useState(false);
  const [menuPos, setMenuPos] = useState(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(session.title || '');
  const inputRef = useRef(null);
  const menuButtonRef = useRef(null);
  const rename = useStore((s) => s.renameSession);
  const togglePin = useStore((s) => s.togglePin);
  const openSessionInfo = useStore((s) => s.openSessionInfo);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(false);
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  const openMenu = () => {
    const button = menuButtonRef.current;
    const rect = button?.getBoundingClientRect();
    const menuHeight = 208;
    const top = rect
      ? (rect.bottom + menuHeight > window.innerHeight
        ? Math.max(8, rect.top - menuHeight)
        : rect.bottom + 4)
      : 48;
    const right = rect ? Math.max(8, window.innerWidth - rect.right) : 12;
    setMenuPos({ top, right });
    setMenu(true);
  };

  const commit = () => {
    const clean = title.trim();
    rename(session.id, clean);
    if (active && clean) {
      request('set_session_name', { name: clean }, 8000).catch(() => {});
    }
    setEditing(false);
    setMenu(false);
  };

  if (editing) {
    return (
      <div className="session-row editing">
        <span className="session-dot" />
        <input
          ref={inputRef}
          className="session-rename"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              setTitle(session.title || '');
              setEditing(false);
            }
          }}
        />
      </div>
    );
  }

  return (
    <div
      className={`session-row ${active ? 'active' : ''}`}
      onClick={() => onSelect(session.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu();
      }}
    >
      <span className="session-dot" />
      <span className="session-title">{session.title || '未命名任务'}</span>
      {hasDraft ? <span className="session-draft-badge">草稿</span> : null}
      <span className="session-time">{relative(session.updatedAt)}</span>
      <button
        ref={menuButtonRef}
        className="session-more"
        title="更多"
        onClick={(e) => {
          e.stopPropagation();
          if (menu) setMenu(false);
          else openMenu();
        }}
      >
        <MoreHorizontal size={13} />
      </button>
      {menu ? createPortal(
        <>
          <div className="row-menu-mask" onClick={(e) => { e.stopPropagation(); setMenu(false); }} />
          <div
            className="row-menu row-menu-fixed"
            style={{ top: menuPos?.top ?? 48, right: menuPos?.right ?? 12 }}
            onClick={(e) => e.stopPropagation()}
          >
            <button onClick={() => { setEditing(true); setMenu(false); }}>
              <Pencil size={13} /> 重命名
            </button>
            <button onClick={() => { togglePin(session.id); setMenu(false); }}>
              {session.pinned ? <PinOff size={13} /> : <Pin size={13} />}
              {session.pinned ? '取消置顶' : '置顶'}
            </button>
            <button onClick={() => { onFork?.(session.id); setMenu(false); }}>
              <GitBranch size={13} /> 分叉会话
            </button>
            {active ? (
              <button onClick={() => { openSessionInfo(); setMenu(false); }}>
                <Info size={13} /> 会话信息
              </button>
            ) : null}
            <button onClick={() => { onArchive(session.id); setMenu(false); }}>
              <Archive size={13} /> 归档
            </button>
            <button className="danger" onClick={() => { onDelete(session.id); setMenu(false); }}>
              <Trash2 size={13} /> 删除
            </button>
          </div>
        </>,
        document.body,
      ) : null}
    </div>
  );
}

export default function Sidebar({ onNew, onSelect, onDelete, onArchive, onFork, onWorkspace, onSwitchProfile, onCreateProfile }) {
  const sessions = useStore((s) => s.sessions);
  const profiles = useStore((s) => s.profiles);
  const activeProfileId = useStore((s) => s.activeProfileId);
  const drafts = useStore((s) => s.drafts);
  const activeId = useStore((s) => s.activeSessionId);
  const toggleLeft = useStore((s) => s.toggleLeft);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(12);
  const [sortBy, setSortBy] = useState(() => localStorage.getItem('pi-agent.sidebar-sort') || 'updated');
  const [sortOpen, setSortOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileDialogOpen, setProfileDialogOpen] = useState(false);
  const [profileName, setProfileName] = useState('');
  const sortRef = useRef(null);
  const profileMenuRef = useRef(null);
  const activeProfile = profiles.find((profile) => profile.id === activeProfileId) || profiles[0];

  useEffect(() => { setVisibleCount(12); }, [query]);

  useEffect(() => {
    if (!sortOpen) return undefined;
    const close = (event) => {
      if (sortRef.current && !sortRef.current.contains(event.target)) setSortOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [sortOpen]);

  useEffect(() => {
    if (!profileMenuOpen) return undefined;
    const close = (event) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target)) setProfileMenuOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [profileMenuOpen]);

  useEffect(() => {
    if (!profileDialogOpen) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setProfileDialogOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [profileDialogOpen]);

  const chooseSort = (value) => {
    setSortBy(value);
    localStorage.setItem('pi-agent.sidebar-sort', value);
    setSortOpen(false);
  };

  const { pinned, groups, hasMore, remaining } = useMemo(() => {
    const filtered = sessions
      .filter((s) => s.profileId === activeProfileId)
      .filter((s) => !s.archived && (!query || (s.title || '').toLowerCase().includes(query.toLowerCase())))
      .sort((a, b) => {
        if (sortBy === 'created') return (b.createdAt || 0) - (a.createdAt || 0);
        if (sortBy === 'title') return (a.title || '').localeCompare(b.title || '', 'zh-CN');
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });
    const pinnedList = filtered.filter((s) => s.pinned);
    const rest = filtered.filter((s) => !s.pinned);
    const shown = rest.slice(0, visibleCount);
    const activeSession = rest.find((s) => s.id === activeId);
    const visible = activeSession && !shown.some((s) => s.id === activeSession.id)
      ? [activeSession, ...shown]
      : shown;
    return {
      pinned: pinnedList,
      groups: sortBy === 'title' ? (visible.length ? [{ label: '按标题', items: visible }] : []) : groupSessions(visible),
      hasMore: shown.length < rest.length,
      remaining: rest.length - shown.length,
    };
  }, [sessions, query, visibleCount, activeId, sortBy, activeProfileId]);

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <button className="tb-icon active sb-collapse" onClick={toggleLeft} title="收起左侧栏">
          <PanelLeft size={15} />
        </button>
      </div>
      <div className="sb-nav">
        <button className="nav-row" onClick={onNew}>
          <Plus size={16} />
          <span>新建会话</span>
          <kbd>Ctrl N</kbd>
        </button>
        <button className={`nav-row ${view === 'projects' ? 'active' : ''}`} onClick={() => setView('projects')}><FolderGit2 size={16} /><span>项目</span></button>
        <button className={`nav-row ${view === 'kanban' ? 'active' : ''}`} onClick={() => setView('kanban')}><Columns3 size={16} /><span>看板</span></button>
        <button className={`nav-row ${view === 'capabilities' ? 'active' : ''}`} onClick={() => setView('capabilities')}><Wrench size={16} /><span>技能与工具</span></button>
        <button className={`nav-row ${view === 'messaging' ? 'active' : ''}`} onClick={() => setView('messaging')}><MessageSquare size={16} /><span>消息平台</span></button>
        <button className={`nav-row ${view === 'artifacts' ? 'active' : ''}`} onClick={() => setView('artifacts')}><Package size={16} /><span>产物</span></button>
        <button className={`nav-row ${view === 'work' ? 'active' : ''}`} onClick={() => setView('work')}><GitCompare size={16} /><span>工作区</span></button>
        <button className={`nav-row ${view === 'cron' ? 'active' : ''}`} onClick={() => setView('cron')}><Clock size={16} /><span>定时任务</span></button>
      </div>

      <div className="sb-search">
        <Search size={14} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索会话..."
          spellCheck={false}
        />
      </div>

      <div className="sb-scroll">
        <div className="sb-section">
          <div className="sb-section-head">已置顶</div>
          {pinned.length ? (
            pinned.map((session) => (
              <SessionRow
                key={session.id}
                session={session}
                active={session.id === activeId}
                hasDraft={Boolean(drafts[session.id]?.trim())}
                onSelect={onSelect}
                onDelete={onDelete}
                onArchive={onArchive}
                onFork={onFork}
              />
            ))
          ) : (
            <div className="sb-empty-hint">
              <Pin size={12} />
              <span>右键或 ··· 菜单可置顶会话</span>
            </div>
          )}
        </div>

        <div className="sb-section">
          <div className="sb-section-head">
            <span>会话</span>
            <div className="sb-sort-wrap" ref={sortRef}>
              <button className={`sb-sort-btn ${sortOpen ? 'active' : ''}`} onClick={() => setSortOpen((open) => !open)} title="会话排序">
                <SlidersHorizontal size={13} />
              </button>
              {sortOpen ? (
                <div className="sb-sort-menu">
                  <div className="sb-sort-head">排序方式</div>
                  <button onClick={() => chooseSort('updated')}><span>{sortBy === 'updated' ? <Check size={12} /> : null}</span>最近更新</button>
                  <button onClick={() => chooseSort('created')}><span>{sortBy === 'created' ? <Check size={12} /> : null}</span>创建时间</button>
                  <button onClick={() => chooseSort('title')}><span>{sortBy === 'title' ? <Check size={12} /> : null}</span>标题 A-Z</button>
                </div>
              ) : null}
            </div>
          </div>
          {groups.map((group) => (
            <div key={group.label} className="sb-group">
              <div className="sb-group-label">{group.label}</div>
              {group.items.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  active={session.id === activeId}
                  hasDraft={Boolean(drafts[session.id]?.trim())}
                  onSelect={onSelect}
                  onDelete={onDelete}
                  onArchive={onArchive}
                  onFork={onFork}
                />
              ))}
            </div>
          ))}
          {!groups.length && !pinned.length ? <div className="sb-empty">没有匹配的会话</div> : null}
          {hasMore ? (
            <button className="sb-load-more" onClick={() => setVisibleCount((count) => count + 12)}>
              <ChevronDown size={13} />
              <span>加载更多历史</span>
              <small>{remaining}</small>
            </button>
          ) : null}
        </div>
      </div>

      <div className="sb-foot">
        <div className="profile-rail" ref={profileMenuRef}>
          <button
            className="profile-pill"
            title={`当前配置档案：${activeProfile?.name || '默认配置'}`}
            onClick={() => setProfileMenuOpen((open) => !open)}
          >
            <span className="profile-avatar">{(activeProfile?.name || '默').slice(0, 1)}</span>
            <span className="profile-name">{activeProfile?.name || '默认配置'}</span>
            <ChevronDown size={12} className={profileMenuOpen ? 'open' : ''} />
          </button>
          {profileMenuOpen ? (
            <div className="profile-menu">
              <div className="profile-menu-head">配置档案</div>
              {profiles.map((profile) => (
                <button
                  key={profile.id}
                  className={profile.id === activeProfileId ? 'active' : ''}
                  onClick={() => {
                    setProfileMenuOpen(false);
                    if (profile.id !== activeProfileId) onSwitchProfile?.(profile.id);
                  }}
                >
                  <span className="profile-menu-avatar">{profile.name.slice(0, 1)}</span>
                  <span className="profile-menu-name">{profile.name}</span>
                  {profile.id === activeProfileId ? <Check size={12} /> : null}
                </button>
              ))}
              <div className="profile-menu-sep" />
              <button
                onClick={() => {
                  setProfileMenuOpen(false);
                  setProfileName('');
                  setProfileDialogOpen(true);
                }}
              >
                <Plus size={13} /> 新建配置档案
              </button>
            </div>
          ) : null}
        </div>
        <div className="sb-foot-right">
          <button
            className="sb-foot-icon"
            title="新建配置档案"
            onClick={() => {
              setProfileName('');
              setProfileDialogOpen(true);
            }}
          >
            <Plus size={15} />
          </button>
          <button className="sb-foot-icon" onClick={onWorkspace} title="切换工作区"><FolderOpen size={15} /></button>
        </div>
      </div>

      {profileDialogOpen ? (
        <div className="modal-mask" onMouseDown={() => setProfileDialogOpen(false)}>
          <div className="confirm-modal profile-create-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="profile-dialog-head">
              <span className="profile-avatar large">{(profileName.trim() || '新').slice(0, 1)}</span>
              <div>
                <h3>新建配置档案</h3>
                <p>每个档案独立保存会话列表、当前模型和工作区。</p>
              </div>
            </div>
            <label className="field-label">
              档案名称
              <input
                className="field-input"
                autoFocus
                value={profileName}
                onChange={(event) => setProfileName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    if (profileName.trim()) {
                      onCreateProfile?.(profileName.trim()).then((ok) => {
                        if (ok) {
                          setProfileDialogOpen(false);
                          setProfileName('');
                        }
                      });
                    }
                  }
                }}
                placeholder="例如：客户项目、个人事务"
                maxLength={120}
              />
            </label>
            <div className="settings-actions">
              <button
                className="btn primary"
                disabled={!profileName.trim()}
                onClick={() => {
                  onCreateProfile?.(profileName.trim()).then((ok) => {
                    if (ok) {
                      setProfileDialogOpen(false);
                      setProfileName('');
                    }
                  });
                }}
              >
                创建并切换
              </button>
              <button className="btn ghost" onClick={() => setProfileDialogOpen(false)}>取消</button>
            </div>
          </div>
        </div>
      ) : null}
    </aside>
  );
}
