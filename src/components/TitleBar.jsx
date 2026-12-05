import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Minus,
  Square,
  X,
  Plus,
  Settings,
  PanelRight,
  PanelBottom,
  Columns2,
} from 'lucide-react';
import { useStore } from '../store';

export default function TitleBar({ onNew, onToggleRight, onSelectTab, onCloseTab }) {
  const [maximized, setMaximized] = useState(false);
  const activeId = useStore((s) => s.activeSessionId);
  const tabs = useStore((s) => s.tabs);
  const sessions = useStore((s) => s.sessions);
  const status = useStore((s) => s.status);
  const openSettings = useStore((s) => s.openSettings);
  const rightOpen = useStore((s) => s.rightOpen);
  const toggleRight = useStore((s) => s.toggleRight);
  const setLeftWidth = useStore((s) => s.setLeftWidth);
  const setRightWidth = useStore((s) => s.setRightWidth);
  const statusbarOpen = useStore((s) => s.statusbarOpen);
  const toggleStatusbar = useStore((s) => s.toggleStatusbar);
  const layoutMode = useStore((s) => s.layoutMode);
  const toggleLayout = useStore((s) => s.toggleLayout);
  const win = getCurrentWindow();

  useEffect(() => {
    win.isMaximized().then(setMaximized).catch(() => {});
  }, []);

  const toggle = async () => {
    await win.toggleMaximize();
    setMaximized(await win.isMaximized());
  };

  const resetWidths = () => {
    setLeftWidth(237);
    setRightWidth(248);
  };

  const byId = new Map(sessions.map((s) => [s.id, s]));

  return (
    <header className="tabbar" data-tauri-drag-region>
      <div className="tabs-strip" data-tauri-drag-region>
        {tabs.map((id) => {
          const session = byId.get(id);
          if (!session) return null;
          const active = id === activeId;
          return (
            <div
              key={id}
              className={`tab-item ${active ? 'active' : ''}`}
              onClick={() => onSelectTab(id)}
              title={session.title || '新任务'}
            >
              <span className={`tab-dot ${active ? status : ''}`} />
              <span className="tab-title">{session.title || '新任务'}</span>
              <button
                className="tab-close"
                title="关闭标签页"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(id);
                }}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
        <button className="tab-add" onClick={onNew} title="新建会话"><Plus size={14} /></button>
      </div>
      <div className="tabbar-fill" data-tauri-drag-region />
      <div className="tabbar-actions">
        <button
          className={`tb-icon ${layoutMode ? 'active' : ''}`}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey) resetWidths();
            else toggleLayout();
          }}
          title={layoutMode ? '退出布局编辑（Ctrl+点击重置宽度）' : '布局编辑（Ctrl+点击重置宽度）'}
        >
          <Columns2 size={15} />
        </button>
        <button className={`tb-icon ${statusbarOpen ? 'active' : ''}`} onClick={toggleStatusbar} title="收起/展开状态栏"><PanelBottom size={15} /></button>
        <button className={`tb-icon ${rightOpen ? 'active' : ''}`} onClick={onToggleRight} title="收起/展开右侧栏"><PanelRight size={15} /></button>
        <button className="tb-icon" onClick={() => openSettings(true)} title="设置"><Settings size={15} /></button>
      </div>
      <div className="window-controls">
        <button className="win-btn" onClick={() => win.minimize()} title="最小化"><Minus size={14} /></button>
        <button className="win-btn" onClick={toggle} title={maximized ? '还原' : '最大化'}><Square size={11} /></button>
        <button className="win-btn close" onClick={() => win.close()} title="关闭"><X size={14} /></button>
      </div>
    </header>
  );
}
