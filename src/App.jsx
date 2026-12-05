import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { AlertTriangle, Columns2, PanelLeftOpen, PanelRightOpen } from 'lucide-react';
import TitleBar from './components/TitleBar';
import Sidebar from './components/Sidebar';
import ChatView from './components/ChatView';
import CapabilitiesPage from './pages/CapabilitiesPage';
import MessagingPage from './pages/MessagingPage';
import ArtifactsPage from './pages/ArtifactsPage';
import CronPage from './pages/CronPage';
import WorkPage from './pages/WorkPage';
import ProjectsPage from './pages/ProjectsPage';
import KanbanPage from './pages/KanbanPage';
import RightPanel from './components/RightPanel';
import StatusBar from './components/StatusBar';
import SettingsDialog from './components/SettingsDialog';
import SessionInfoDialog from './components/SessionInfoDialog';
import ExtensionDialog from './components/ExtensionDialog';
import PaneResizer from './components/PaneResizer';
import SearchDialog from './components/SearchDialog';
import { useStore } from './store';
import { applyEvent, answerDialog, hydrate } from './agent';
import { start, stop } from './rpc';
import { startScheduler } from './scheduler';

export default function App() {
  const rightOpen = useStore((s) => s.rightOpen);
  const leftOpen = useStore((s) => s.leftOpen);
  const leftWidth = useStore((s) => s.leftWidth);
  const rightWidth = useStore((s) => s.rightWidth);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const openSettings = useStore((s) => s.openSettings);
  const dialogs = useStore((s) => s.dialogs);
  const extensionDialog = useStore((s) => s.extensionDialog);
  const toasts = useStore((s) => s.toasts);
  const view = useStore((s) => s.view);
  const statusbarOpen = useStore((s) => s.statusbarOpen);
  const layoutMode = useStore((s) => s.layoutMode);
  const toggleLayout = useStore((s) => s.toggleLayout);
  const setLeftWidth = useStore((s) => s.setLeftWidth);
  const setRightWidth = useStore((s) => s.setRightWidth);
  const allSessions = useStore((s) => s.sessions);
  const activeProfileId = useStore((s) => s.activeProfileId);
  const sessionInfoOpen = useStore((s) => s.sessionInfoOpen);
  const browserOpen = useStore((s) => s.browserOpen);
  const [searchOpen, setSearchOpen] = useState(false);

  const overlayOpen = Boolean(settingsOpen || sessionInfoOpen || extensionDialog || dialogs.length || searchOpen);
  useEffect(() => {
    if (overlayOpen) {
      invoke('browser_native_hide').catch(() => {});
    } else if (browserOpen) {
      invoke('browser_native_show').catch(() => {});
    }
  }, [overlayOpen, browserOpen]);

  useEffect(() => {
    if (!layoutMode) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') toggleLayout();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [layoutMode, toggleLayout]);

  const boot = async (sessionId, forkFrom = null) => {
    const st = useStore.getState();
    st.setStatus('starting');
    st.setConnected(false);
    try {
      const model = st.model ? `${st.model.provider}/${st.model.id}` : null;
      const info = await start(sessionId, model, st.workspace || null, forkFrom);
      st.setRpiInfo(info);
      st.setConnected(true);
      st.setStatus('idle');
      await hydrate();
    } catch (err) {
      st.setStatus('error', err?.message || String(err));
    }
  };

  const restart = async () => {
    const st = useStore.getState();
    await stop().catch(() => {});
    st.setMessages([]);
    await boot(st.activeSessionId);
  };

  const newSession = async () => {
    const st = useStore.getState();
    const session = st.createSession();
    await stop().catch(() => {});
    await boot(session.id);
  };

  const chooseWorkspace = async () => {
    const picked = await invoke('pick_folder');
    if (!picked) return;
    await switchWorkspace(picked);
  };

  const switchWorkspace = async (path) => {
    const st = useStore.getState();
    if (!path) return;
    if (path === st.workspace) {
      st.setView('chat');
      return;
    }
    st.upsertProject(path);
    st.setWorkspace(path);
    await stop().catch(() => {});
    await boot(st.activeSessionId);
    useStore.getState().setView('chat');
  };

  const switchProfile = async (profileId) => {
    const st = useStore.getState();
    if (profileId === st.activeProfileId && st.connected) {
      st.setView('chat');
      return;
    }
    await stop().catch(() => {});
    const next = st.switchProfile(profileId);
    if (next) await boot(next);
  };

  const createProfile = async (name) => {
    const st = useStore.getState();
    const profile = st.createProfile(name);
    if (!profile) return false;
    await switchProfile(profile.id);
    return true;
  };

  const selectSession = async (id) => {
    const st = useStore.getState();
    if (id === st.activeSessionId && st.connected) {
      st.setView('chat');
      return;
    }
    st.selectSession(id);
    await stop().catch(() => {});
    await boot(id);
  };

  const deleteSession = async (id) => {
    const st = useStore.getState();
    const wasActive = id === st.activeSessionId;
    const nextId = st.deleteSession(id);
    if (wasActive) {
      await stop().catch(() => {});
      await boot(nextId);
    }
  };

  const forkSession = async (sourceId) => {
    const st = useStore.getState();
    const source = st.sessions.find((s) => s.id === sourceId);
    const session = st.createSession();
    if (source?.title) st.renameSession(session.id, `${source.title} · 分叉`);
    await stop().catch(() => {});
    await boot(session.id, sourceId);
  };

  const importSession = async () => {
    try {
      const source = await invoke('pick_session_file');
      if (!source) return;
      const st = useStore.getState();
      const session = st.createSession();
      st.renameSession(session.id, '导入的 Pi 会话');
      await stop().catch(() => {});
      await boot(session.id, source);
    } catch (err) {
      useStore.getState().setStatus('error', String(err?.message || err));
    }
  };

  const archiveSession = async (id) => {
    const st = useStore.getState();
    const wasActive = id === st.activeSessionId;
    st.archiveSession(id);
    if (wasActive) {
      const next = useStore.getState().sessions.find((s) => !s.archived && s.profileId === useStore.getState().activeProfileId);
      if (next) {
        useStore.getState().selectSession(next.id);
        await stop().catch(() => {});
        await boot(next.id);
      } else {
        await newSession();
      }
    }
  };

  const selectTab = async (id) => {
    const st = useStore.getState();
    if (id === st.activeSessionId) {
      st.setView('chat');
      return;
    }
    st.selectSession(id);
    await stop().catch(() => {});
    await boot(id);
  };

  const closeTab = async (id) => {
    const st = useStore.getState();
    const wasActive = id === st.activeSessionId;
    const next = st.closeTab(id);
    if (wasActive) {
      await stop().catch(() => {});
      await boot(next);
    }
  };

  const handleSearchAction = async (action) => {
    if (action.type === 'new') await newSession();
    else if (action.type === 'settings') openSettings(true);
    else if (action.type === 'workspace') await chooseWorkspace();
    else if (action.type === 'import') await importSession();
    else if (action.type === 'toggle-right') useStore.getState().toggleRight();
    else if (action.type === 'view') useStore.getState().setView(action.view);
    else if (action.type === 'restart') await restart();
  };

  useEffect(() => {
    document.title = 'PI Agent';
    getCurrentWindow().setTitle('PI Agent').catch(() => {});
  }, []);

  useEffect(() => {
    let disposers = [];
    (async () => {
      disposers.push(await listen('rpi-event', (e) => applyEvent(e.payload)));
      disposers.push(await listen('rpi-log', (e) => useStore.getState().addLog(e.payload)));
      disposers.push(
        await listen('rpi-exit', () => {
          const st = useStore.getState();
          st.setConnected(false);
          if (st.status === 'running') st.setStatus('error', 'pi 进程已退出');
        }),
      );
      invoke('read_settings')
        .then((settings) => useStore.getState().setMessagingTargets(settings?.messaging?.targets || []))
        .catch(() => {});
      await boot(useStore.getState().activeSessionId);
    })();
    const stopScheduler = startScheduler();
    const onKey = (e) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        newSession();
      }
      if (e.ctrlKey && e.key === ',') {
        e.preventDefault();
        openSettings(true);
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      stopScheduler();
      disposers.forEach((fn) => fn());
    };
  }, []);

  const dialog = dialogs[0];

  return (
    <div className={`app ${leftOpen ? '' : 'left-collapsed'} ${statusbarOpen ? '' : 'statusbar-off'} ${layoutMode ? 'layout-mode' : ''}`} style={{ '--left-w': `${leftWidth}px`, '--right-w': `${rightWidth}px` }}>
      {leftOpen ? (
        <>
          <Sidebar onNew={newSession} onSelect={selectSession} onDelete={deleteSession} onArchive={archiveSession} onFork={forkSession} onWorkspace={chooseWorkspace} onSwitchProfile={switchProfile} onCreateProfile={createProfile} />
          <PaneResizer side="left" />
        </>
      ) : (
        <div className="side-rail left">
          <button onClick={() => useStore.getState().toggleLeft()} title="展开左侧栏">
            <PanelLeftOpen size={15} />
          </button>
        </div>
      )}
      <div className="workspace">
        <TitleBar
          onNew={newSession}
          onToggleRight={() => useStore.getState().toggleRight()}
          onSelectTab={selectTab}
          onCloseTab={closeTab}
        />
        {layoutMode ? (
          <div className="layout-hint">
            <Columns2 size={13} />
            <span>布局模式 · 拖动分隔条调整面板</span>
            <button onClick={() => { setLeftWidth(237); setRightWidth(248); }}>重置宽度</button>
            <button onClick={toggleLayout}>完成</button>
          </div>
        ) : null}
        <div className="workspace-body">
          {view === 'capabilities' ? <CapabilitiesPage /> : null}
          {view === 'messaging' ? <MessagingPage /> : null}
          {view === 'artifacts' ? <ArtifactsPage /> : null}
          {view === 'cron' ? <CronPage /> : null}
          {view === 'work' ? <WorkPage /> : null}
          {view === 'projects' ? <ProjectsPage onOpenProject={switchWorkspace} onImportSession={importSession} /> : null}
          {view === 'kanban' ? <KanbanPage /> : null}
          {view === 'chat' ? <ChatView /> : null}
          {rightOpen ? (
            <>
              <PaneResizer side="right" />
              <RightPanel />
            </>
          ) : (
            <div className="side-rail right">
              <button onClick={() => useStore.getState().toggleRight()} title="展开文件与终端">
                <PanelRightOpen size={15} />
              </button>
            </div>
          )}
        </div>
      </div>
      {statusbarOpen ? <StatusBar /> : null}

      <SettingsDialog
        open={settingsOpen}
        onClose={() => openSettings(false)}
        onRestart={async () => {
          openSettings(false);
          await restart();
        }}
      />

      <SearchDialog
        open={searchOpen}
        sessions={allSessions.filter((session) => session.profileId === activeProfileId)}
        onClose={() => setSearchOpen(false)}
        onSelectSession={(id) => { setSearchOpen(false); selectSession(id); }}
        onAction={handleSearchAction}
      />

      <ExtensionDialog dialog={extensionDialog} />
      <SessionInfoDialog />

      <div className="toast-stack">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast ${toast.type}`}>
            {toast.message}
          </div>
        ))}
      </div>

      {dialog ? (
        <div className="modal-mask">
          <div className="confirm-modal">
            <div className="confirm-icon"><AlertTriangle size={18} /></div>
            <h3>pi 请求确认</h3>
            <pre className="confirm-body">
              {typeof dialog.ui === 'string' ? dialog.ui : JSON.stringify(dialog.ui, null, 2)}
            </pre>
            <div className="confirm-actions">
              <button
                className="btn ghost"
                onClick={() => {
                  answerDialog(dialog.requestId, false);
                  useStore.getState().resolveDialog(dialog.requestId);
                }}
              >
                拒绝
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  answerDialog(dialog.requestId, true);
                  useStore.getState().resolveDialog(dialog.requestId);
                }}
              >
                允许
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
