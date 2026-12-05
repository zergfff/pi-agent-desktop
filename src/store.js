import { create } from 'zustand';
import { normalizeUrl } from './url';

const STORAGE_KEY = 'pi-agent.v1';
const LEGACY_STORAGE_KEY = 'rpi-hermes.v1';
let browserPersistTimer = null;

function loadSaved() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

const saved = loadSaved();
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `s-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const stripAnsi = (text) => String(text ?? '').replace(/\x1b\[[0-9;]*m/g, '');
let draftPersistTimer = null;

function newSession(title = '新任务', profileId = 'default') {
  const now = Date.now();
  return { id: uid(), title, createdAt: now, updatedAt: now, pinned: false, archived: false, profileId };
}

const savedProfiles = Array.isArray(saved.profiles) && saved.profiles.length
  ? saved.profiles
  : [{
      id: 'default',
      name: '默认配置',
      workspace: saved.workspace || '',
      model: saved.model || null,
      createdAt: Date.now(),
    }];
const validProfileIds = new Set(savedProfiles.map((profile) => profile.id));
const initialSessions = (Array.isArray(saved.sessions) && saved.sessions.length ? saved.sessions : [newSession()])
  .map((session) => ({
    ...session,
    profileId: validProfileIds.has(session.profileId) ? session.profileId : savedProfiles[0].id,
  }));

const initialActive = saved.activeSessionId && initialSessions.some((s) => s.id === saved.activeSessionId)
  ? saved.activeSessionId
  : initialSessions[0].id;
const initialActiveProfile = initialSessions.find((s) => s.id === initialActive)?.profileId
  || (validProfileIds.has(saved.activeProfileId) ? saved.activeProfileId : savedProfiles[0].id);
const initialTabs = Array.isArray(saved.tabs)
  ? saved.tabs.filter((id) => initialSessions.some((s) => s.id === id && s.profileId === initialActiveProfile))
  : [];
if (!initialTabs.includes(initialActive)) initialTabs.unshift(initialActive);

export const useStore = create((set, get) => ({
  sessions: initialSessions,
  profiles: savedProfiles,
  activeProfileId: initialActiveProfile,
  activeSessionId: initialActive,
  tabs: initialTabs,
  messages: [],
  models: [],
  model: saved.model || null,
  workspace: saved.workspace || '',
  projects: Array.isArray(saved.projects) ? saved.projects : [],
  browserTabs: Array.isArray(saved.browserTabs) ? saved.browserTabs : [],
  browserActiveTab: saved.browserActiveTab || '',
  browserUA: saved.browserUA === 'desktop' ? 'desktop' : 'mobile',
  browserAdblock: saved.browserAdblock === true,
  browserOpen: false,
  closedBrowserTabs: [],
  thinkingLevel: null,
  context: null,
  rate: 0,
  status: 'starting',
  error: null,
  logs: [],
  stats: null,
  dialogs: [],
  extensionDialog: null,
  extensionStatus: {},
  extensionWidget: null,
  toasts: [],
  draft: '',
  drafts: saved.drafts && typeof saved.drafts === 'object' ? saved.drafts : {},
  view: 'chat',
  layoutMode: false,
  toggleLayout() { set((st) => ({ layoutMode: !st.layoutMode })); },
  sessionInfoOpen: false,
  openSessionInfo() { set({ sessionInfoOpen: true }); },
  closeSessionInfo() { set({ sessionInfoOpen: false }); },
  statusbarHidden: Array.isArray(saved.statusbarHidden) ? saved.statusbarHidden : [],
  statusbarOpen: saved.statusbarOpen !== false,
  statusbarMenuOpen: false,
  messagingTargets: [],
  queue: [],
  drainedQueue: [],
  settingsOpen: false,
  rightOpen: true,
  leftOpen: true,
  leftWidth: Math.min(420, Math.max(190, Number(saved.leftWidth) || 237)),
  rightWidth: Math.min(520, Math.max(220, Number(saved.rightWidth) || 248)),
  termPct: Math.min(75, Math.max(18, Number(saved.termPct) || 38)),
  connected: false,
  rpiInfo: null,
  agentActive: false,

  persist() {
    const { sessions, profiles, activeProfileId, activeSessionId, model, workspace, projects, tabs, statusbarHidden, statusbarOpen, leftWidth, rightWidth, termPct, browserTabs, browserActiveTab, browserUA, browserAdblock, drafts } = get();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ sessions, profiles, activeProfileId, activeSessionId, model, workspace, projects, tabs, statusbarHidden, statusbarOpen, leftWidth, rightWidth, termPct, browserTabs, browserActiveTab, browserUA, browserAdblock, drafts }));
  },

  createSession() {
    const s = newSession('新任务', get().activeProfileId);
    set((st) => ({
      sessions: [s, ...st.sessions],
      activeSessionId: s.id,
      tabs: [s.id, ...st.tabs.filter((id) => id !== s.id)],
      view: 'chat',
      messages: [],
      queue: [],
      error: null,
      stats: null,
      status: 'starting',
    }));
    get().persist();
    return s;
  },

  createProfile(name) {
    const clean = String(name || '').trim();
    if (!clean) return null;
    const existing = get().profiles.find((profile) => profile.name.toLowerCase() === clean.toLowerCase());
    if (existing) return existing;
    const profile = {
      id: uid(),
      name: clean,
      workspace: get().workspace,
      model: get().model,
      createdAt: Date.now(),
    };
    set((st) => ({ profiles: [...st.profiles, profile] }));
    get().persist();
    return profile;
  },

  switchProfile(profileId) {
    const st = get();
    const profile = st.profiles.find((item) => item.id === profileId);
    if (!profile) return null;
    const existing = st.sessions
      .filter((session) => session.profileId === profileId && !session.archived)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const target = existing[0] || newSession('新任务', profileId);
    set({
      profiles: st.profiles,
      activeProfileId: profileId,
      workspace: profile.workspace || st.workspace,
      model: profile.model || st.model,
      sessions: existing.length ? st.sessions : [target, ...st.sessions],
      activeSessionId: target.id,
      tabs: [target.id],
      view: 'chat',
      messages: [],
      queue: [],
      error: null,
      stats: null,
      status: 'starting',
    });
    get().persist();
    return target.id;
  },

  selectSession(id) {
    const st = get();
    const target = st.sessions.find((session) => session.id === id);
    const profile = target ? st.profiles.find((item) => item.id === target.profileId) : null;
    set({
      activeSessionId: id,
      activeProfileId: target?.profileId || st.activeProfileId,
      workspace: profile?.workspace || st.workspace,
      model: profile?.model || st.model,
      tabs: st.tabs.includes(id) ? st.tabs : [...st.tabs, id],
      view: 'chat',
      messages: [],
      queue: [],
      error: null,
      stats: null,
      status: 'starting',
    });
    get().persist();
  },

  closeTab(id) {
    const st = get();
    const tabs = st.tabs.filter((tab) => tab !== id);
    if (st.activeSessionId !== id) {
      set({ tabs });
      get().persist();
      return st.activeSessionId;
    }
    const next = tabs[tabs.length - 1] || st.sessions.find((s) => s.id !== id && !s.archived && s.profileId === st.activeProfileId)?.id;
    if (!next) {
      const created = newSession('新任务', st.activeProfileId);
      set({ sessions: [created, ...st.sessions], activeSessionId: created.id, tabs: [created.id], status: 'starting' });
      get().persist();
      return created.id;
    }
    set({ tabs, activeSessionId: next, messages: [], queue: [], status: 'starting', error: null });
    get().persist();
    return next;
  },

  renameSession(id, title) {
    const clean = (title || '').trim();
    if (!clean) return;
    set((st) => ({
      sessions: st.sessions.map((s) => (s.id === id ? { ...s, title: clean, updatedAt: Date.now() } : s)),
    }));
    get().persist();
  },

  togglePin(id) {
    set((st) => ({
      sessions: st.sessions.map((s) => (s.id === id ? { ...s, pinned: !s.pinned } : s)),
    }));
    get().persist();
  },

  archiveSession(id) {
    set((st) => ({
      sessions: st.sessions.map((s) => (s.id === id ? { ...s, archived: !s.archived } : s)),
      tabs: st.tabs.filter((tab) => tab !== id),
    }));
    get().persist();
  },

  deleteSession(id) {
    const target = get().sessions.find((s) => s.id === id);
    const profileId = target?.profileId || get().activeProfileId;
    const rest = get().sessions.filter((s) => s.id !== id && !s.archived && s.profileId === profileId);
    const next = rest.length ? rest : [newSession('新任务', profileId)];
    const active = get().activeSessionId === id ? next[0].id : get().activeSessionId;
    const tabs = get().tabs.filter((tab) => tab !== id);
    if (!tabs.includes(active)) tabs.unshift(active);
    const drafts = { ...get().drafts };
    delete drafts[id];
    set({
      sessions: rest.length ? rest : [...get().sessions.filter((s) => s.id !== id), next[0]],
      activeSessionId: active,
      tabs,
      drafts,
    });
    get().persist();
    return active;
  },

  setDraft(draft) { set({ draft }); },
  saveDraft(sessionId, text) {
    if (!sessionId) return;
    const value = String(text || '');
    set((st) => {
      const drafts = { ...st.drafts };
      if (value.trim()) drafts[sessionId] = value;
      else delete drafts[sessionId];
      return { drafts };
    });
    if (draftPersistTimer) clearTimeout(draftPersistTimer);
    draftPersistTimer = setTimeout(() => {
      draftPersistTimer = null;
      get().persist();
    }, 250);
  },
  addQueue(text) {
    const item = { id: `q-${Date.now()}-${Math.random().toString(16).slice(2)}`, text, createdAt: Date.now() };
    set((st) => ({ queue: [...st.queue, item] }));
    return item.id;
  },
  removeQueue(id) {
    set((st) => ({ queue: st.queue.filter((item) => item.id !== id) }));
  },
  syncQueue(texts) {
    set((st) => {
      const remaining = [...st.queue];
      const next = texts.map((text) => {
        const index = remaining.findIndex((item) => item.text === text);
        if (index >= 0) return remaining.splice(index, 1)[0];
        return { id: `q-${Date.now()}-${Math.random().toString(16).slice(2)}`, text, createdAt: Date.now() };
      });
      const removed = st.queue.filter((item) => !texts.includes(item.text)).map((item) => item.text);
      return { queue: next, drainedQueue: removed.length ? [...st.drainedQueue, ...removed] : st.drainedQueue };
    });
  },
  clearDrained() { set({ drainedQueue: [] }); },
  clearQueue() { set({ queue: [], drainedQueue: [] }); },
  setView(view) { set({ view }); },
  toggleStatusbarItem(id) {
    set((st) => ({
      statusbarHidden: st.statusbarHidden.includes(id)
        ? st.statusbarHidden.filter((x) => x !== id)
        : [...st.statusbarHidden, id],
    }));
    get().persist();
  },
  resetStatusbar() {
    set({ statusbarHidden: [] });
    get().persist();
  },

  touchSession(patch) {
    const { activeSessionId, sessions } = get();
    const next = sessions
      .map((s) => (s.id === activeSessionId ? { ...s, ...patch, updatedAt: Date.now() } : s))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    set({ sessions: next });
    get().persist();
  },

  setStatus(status, error = null) {
    set({ status, error });
  },
  setModels(models) { set({ models: Array.isArray(models) ? models : [] }); },
  setModel(model) {
    set((st) => ({
      model,
      profiles: st.profiles.map((profile) => (
        profile.id === st.activeProfileId ? { ...profile, model } : profile
      )),
    }));
    get().persist();
  },
  setWorkspace(workspace) {
    set((st) => ({
      workspace,
      profiles: st.profiles.map((profile) => (
        profile.id === st.activeProfileId ? { ...profile, workspace } : profile
      )),
    }));
    get().persist();
  },
  upsertProject(path, name) {
    const cleanPath = String(path || '').replace(/[\\/]+$/, '');
    if (!cleanPath) return null;
    const label = (name || '').trim() || cleanPath.split(/[\\/]/).filter(Boolean).pop() || cleanPath;
    const existing = get().projects.find((p) => p.path.toLowerCase() === cleanPath.toLowerCase());
    const project = {
      id: existing?.id || uid(),
      name: label,
      path: cleanPath,
      createdAt: existing?.createdAt || Date.now(),
      lastOpened: Date.now(),
    };
    set((st) => ({
      projects: existing
        ? st.projects.map((p) => (p.id === existing.id ? project : p))
        : [project, ...st.projects],
    }));
    get().persist();
    return project;
  },
  removeProject(id) {
    set((st) => ({ projects: st.projects.filter((p) => p.id !== id) }));
    get().persist();
  },
  renameProject(id, name) {
    const clean = String(name || '').trim();
    if (!clean) return;
    set((st) => ({ projects: st.projects.map((p) => (p.id === id ? { ...p, name: clean } : p)) }));
    get().persist();
  },
  setThinking(level) { set({ thinkingLevel: level }); },
  setContext(context) { set({ context }); },
  setRate(rate) { set({ rate }); },
  setStats(stats) { set({ stats }); },
  setRpiInfo(info) { set({ rpiInfo: info, connected: true }); },
  setMessagingTargets(messagingTargets) { set({ messagingTargets }); },
  setConnected(v) { set({ connected: v }); },
  setAgentActive(v) { set({ agentActive: v }); },
  pushToast(message, type = 'info') {
    const id = `toast-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    set((st) => ({ toasts: [...st.toasts.slice(-3), { id, message: String(message || ''), type }] }));
    setTimeout(() => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })), 3200);
  },
  addLog(log) {
    if (log?.line && log.line.includes('extensions dir') && log.line.includes('unreadable')) return;
    if (log?.line && log.line.includes('No project session found with id')) return;
    set((st) => {
      const last = st.logs[st.logs.length - 1];
      if (last && last.line === log.line && last.stream === log.stream) return st;
      return { logs: [...st.logs.slice(-199), log] };
    });
  },
  openSettings(open = true) { set({ settingsOpen: open }); },
  toggleRight() { set((st) => ({ rightOpen: !st.rightOpen })); },
  toggleLeft() { set((st) => ({ leftOpen: !st.leftOpen })); },
  toggleStatusbar() { set((st) => ({ statusbarOpen: !st.statusbarOpen })); get().persist(); },
  setLeftWidth(width) {
    set({ leftWidth: Math.min(420, Math.max(190, width)) });
    get().persist();
  },
  setRightWidth(width) {
    set({ rightWidth: Math.min(520, Math.max(220, width)) });
    get().persist();
  },
  setTermPct(termPct) {
    set({ termPct: Math.min(75, Math.max(18, termPct)) });
    get().persist();
  },
  setBrowserOpen(open) { set({ browserOpen: open }); },
  setStatusbarMenuOpen(open) { set({ statusbarMenuOpen: Boolean(open) }); },
  setBrowserUA(mode) {
    set({ browserUA: mode === 'desktop' ? 'desktop' : 'mobile' });
    get().persist();
  },
  setBrowserAdblock(enabled) {
    set({ browserAdblock: Boolean(enabled) });
    get().persist();
  },
  setBrowserActive(id) { set({ browserActiveTab: id }); get().persist(); },
  recordNativeBrowserUrl(id, url) {
    if (!id || !url) return;
    set((st) => ({
      browserTabs: st.browserTabs.map((tab) => {
        if (tab.id !== id) return tab;
        const history = Array.isArray(tab.history) ? tab.history : [];
        const index = Number.isInteger(tab.index) ? tab.index : -1;
        if (history[index] === url) return { ...tab, url };
        const nextHistory = history.slice(0, Math.max(0, index + 1));
        nextHistory.push(url);
        return { ...tab, url, history: nextHistory, index: nextHistory.length - 1 };
      }),
    }));
    if (browserPersistTimer) clearTimeout(browserPersistTimer);
    browserPersistTimer = setTimeout(() => {
      browserPersistTimer = null;
      get().persist();
    }, 350);
  },
  setBrowserZoom(id, zoom) {
    set((st) => ({
      browserTabs: st.browserTabs.map((tab) => (
        tab.id === id ? { ...tab, zoom: Math.min(2, Math.max(0.5, Number(zoom) || 1)) } : tab
      )),
    }));
    get().persist();
  },
  createBrowserTab(url = '', activate = true) {
    const id = `bt-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`;
    const tab = { id, url: '', history: [], index: -1, title: '新标签页', zoom: 1 };
    set((st) => ({
      browserTabs: [...st.browserTabs, tab],
      browserActiveTab: activate ? id : st.browserActiveTab,
    }));
    if (url) get().navigateBrowserTab(id, url);
    get().persist();
    return id;
  },
  navigateBrowserTab(id, url) {
    set((st) => ({
      browserTabs: st.browserTabs.map((tab) => {
        if (tab.id !== id) return tab;
        const history = [...tab.history.slice(0, tab.index + 1), url];
        let title = url;
        try { title = new URL(url).hostname || url; } catch { /* keep url */ }
        return { ...tab, url, history, index: history.length - 1, title };
      }),
    }));
    get().persist();
  },
  browserHistory(id, delta) {
    set((st) => ({
      browserTabs: st.browserTabs.map((tab) => {
        if (tab.id !== id) return tab;
        const index = Math.max(0, Math.min(tab.history.length - 1, tab.index + delta));
        if (index === tab.index) return tab;
        const url = tab.history[index] || tab.url;
        let title = url;
        try { title = new URL(url).hostname || url; } catch { /* keep url */ }
        return { ...tab, url, index, title };
      }),
    }));
    get().persist();
  },
  closeBrowserTab(id) {
    set((st) => {
      const closed = st.browserTabs.find((tab) => tab.id === id);
      const tabs = st.browserTabs.filter((tab) => tab.id !== id);
      const active = st.browserActiveTab === id
        ? (tabs[Math.max(0, st.browserTabs.findIndex((tab) => tab.id === id) - 1)]?.id || tabs[0]?.id || '')
        : st.browserActiveTab;
      return {
        browserTabs: tabs,
        browserActiveTab: active,
        closedBrowserTabs: closed ? [closed, ...st.closedBrowserTabs].slice(0, 10) : st.closedBrowserTabs,
        browserOpen: tabs.length ? st.browserOpen : false,
      };
    });
    get().persist();
  },
  reopenBrowserTab() {
    const st = get();
    const tab = st.closedBrowserTabs[0];
    if (!tab) return;
    set({
      browserTabs: [...st.browserTabs, tab],
      browserActiveTab: tab.id,
      closedBrowserTabs: st.closedBrowserTabs.slice(1),
      browserOpen: true,
    });
    get().persist();
  },
  openInBrowser(url) {
    const target = normalizeUrl(url) || url;
    const st = get();
    let id = st.browserActiveTab;
    const active = st.browserTabs.find((tab) => tab.id === id);
    if (!active || active.url) {
      id = st.createBrowserTab('', true);
    }
    set({ rightOpen: true, browserOpen: true, rightWidth: Math.max(get().rightWidth, 390) });
    get().navigateBrowserTab(id, target);
    get().persist();
  },

  setDialog(dialog) { set((st) => ({ dialogs: [...st.dialogs, dialog] })); },
  resolveDialog(requestId) {
    set((st) => ({ dialogs: st.dialogs.filter((d) => d.requestId !== requestId) }));
  },

  setMessages(messages) { set({ messages: Array.isArray(messages) ? messages : [] }); },

  addUser(text, images = []) {
    const blocks = [];
    if (text) blocks.push({ type: 'text', text });
    for (const img of images || []) {
      if (img?.data) blocks.push({ type: 'image', data: img.data, mimeType: img.mimeType || 'image/png', name: img.name });
    }
    const msg = { id: uid(), role: 'user', blocks };
    set((st) => ({ messages: [...st.messages, msg] }));
    return msg;
  },
  addUserFromRuntime(text, images = []) {
    const st = get();
    const clean = (text || '').trim();
    const drained = st.drainedQueue || [];
    const index = drained.findIndex((item) => item === clean || (item && clean.includes(item)) || (item && item.includes(clean)));
    if (index < 0) return;
    set((s) => ({ drainedQueue: s.drainedQueue.filter((_, i) => i !== index) }));
    get().addUser(text, images);
  },

  beginAssistant(messageId) {
    const id = messageId || uid();
    const existing = get().messages.find((m) => m.id === id);
    const msg = existing || { id, role: 'assistant', streaming: true, blocks: [] };
    if (!existing) set((st) => ({ messages: [...st.messages, msg] }));
    set({ streamingId: id });
    return id;
  },

  appendText(delta) {
    if (!delta) return;
    const st = get();
    let id = st.streamingId;
    if (!id || !st.messages.some((m) => m.id === id && m.role === 'assistant')) {
      id = st.beginAssistant();
    }
    set((s) => ({
      messages: s.messages.map((m) => {
        if (m.id !== id) return m;
        const blocks = [...(m.blocks || [])];
        const last = blocks[blocks.length - 1];
        if (last && last.type === 'text') blocks[blocks.length - 1] = { ...last, text: last.text + delta };
        else blocks.push({ type: 'text', text: delta });
        return { ...m, blocks };
      }),
    }));
  },

  appendThinking(delta) {
    if (!delta) return;
    const st = get();
    let id = st.streamingId;
    if (!id || !st.messages.some((m) => m.id === id && m.role === 'assistant')) {
      id = st.beginAssistant();
    }
    set((s) => ({
      messages: s.messages.map((m) => {
        if (m.id !== id) return m;
        const blocks = [...(m.blocks || [])];
        const last = blocks[blocks.length - 1];
        if (last && last.type === 'thinking') blocks[blocks.length - 1] = { ...last, text: last.text + delta };
        else blocks.push({ type: 'thinking', text: delta });
        return { ...m, blocks };
      }),
    }));
  },

  upsertTool(tool) {
    const st = get();
    let id = st.streamingId;
    if (!id || !st.messages.some((m) => m.id === id && m.role === 'assistant')) {
      id = st.beginAssistant();
    }
    set((s) => ({
      messages: s.messages.map((m) => {
        if (m.id !== id) return m;
        const blocks = [...(m.blocks || [])];
        const idx = blocks.findIndex((b) => b.type === 'tool' && b.callId === tool.callId);
        if (idx >= 0) blocks[idx] = { ...blocks[idx], ...tool };
        else blocks.push({ type: 'tool', ...tool });
        return { ...m, blocks };
      }),
    }));
  },

  finishAssistant() {
    const id = get().streamingId;
    if (!id) return;
    set((s) => {
      const current = s.messages.find((m) => m.id === id);
      const empty = current && current.role === 'assistant' && (current.blocks || []).length === 0;
      return {
        messages: empty ? s.messages.filter((m) => m.id !== id) : s.messages.map((m) => (m.id === id ? { ...m, streaming: false } : m)),
        streamingId: null,
      };
    });
  },

  finalizeAssistant(message) {
    const id = get().streamingId;
    if (!id) return;
    const current = get().messages.find((m) => m.id === id);
    if (!current) return;
    const oldTools = (current.blocks || []).filter((b) => b.type === 'tool');
    const oldById = new Map(oldTools.map((b) => [b.callId, b]));
    const parts = typeof message.content === 'string'
      ? [{ type: 'text', text: message.content }]
      : (Array.isArray(message.content) ? message.content : []);
    const hasToolCalls = parts.some((p) => p?.type === 'toolCall');
    const blocks = [];
    if (!hasToolCalls) blocks.push(...oldTools);
    const used = new Set();
    for (const part of parts) {
      if (part?.type === 'text') blocks.push({ type: 'text', text: part.text || '' });
      else if (part?.type === 'thinking') blocks.push({ type: 'thinking', text: part.thinking || '' });
      else if (part?.type === 'toolCall') {
        const prev = oldById.get(part.id) || {};
        used.add(part.id);
        blocks.push({
          type: 'tool',
          callId: part.id || uid(),
          name: part.name || prev.name || 'tool',
          args: part.arguments ?? prev.args ?? null,
          status: prev.status || 'running',
          output: prev.output ?? null,
          durationMs: prev.durationMs,
        });
      }
    }
    for (const tool of oldTools) {
      if (!used.has(tool.callId) && hasToolCalls) blocks.push(tool);
    }
    if (!blocks.length) {
      set((s) => ({
        messages: s.messages.filter((m) => m.id !== id),
        streamingId: null,
      }));
      return;
    }
    set((s) => ({
      messages: s.messages.map((m) => (m.id === id ? { ...m, blocks, streaming: false } : m)),
    }));
  },

  handleExtensionUI(ev) {
    const method = ev?.method;
    if (method === 'notify') {
      const id = ev.id || `toast-${Date.now()}`;
      set((st) => ({ toasts: [...st.toasts.slice(-3), { id, message: stripAnsi(ev.message), type: ev.notifyType || 'info' }] }));
      setTimeout(() => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })), 4500);
      return;
    }
    if (method === 'setStatus') {
      set((st) => {
        const next = { ...st.extensionStatus };
        if (ev.statusText) next[ev.statusKey || 'ext'] = stripAnsi(ev.statusText);
        else delete next[ev.statusKey || 'ext'];
        return { extensionStatus: next };
      });
      return;
    }
    if (method === 'setWidget') {
      set({ extensionWidget: Array.isArray(ev.widgetLines) && ev.widgetLines.length ? ev.widgetLines.map(stripAnsi) : null });
      return;
    }
    if (method === 'set_editor_text') {
      set({ draft: ev.text || '' });
      return;
    }
    if (method === 'setTitle') {
      set({ windowTitle: ev.title || null });
      return;
    }
    if (['select', 'confirm', 'input', 'editor'].includes(method)) {
      set({ extensionDialog: ev });
    }
  },

  resolveExtensionDialog(id) {
    const st = get();
    set({ extensionDialog: st.extensionDialog?.id === id ? null : st.extensionDialog });
    if (!st.agentActive && st.status === 'running') {
      st.finishAssistant();
      set({ status: 'idle' });
    }
  },
}));
