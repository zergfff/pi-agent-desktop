import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Minus,
  Monitor,
  Plus,
  RotateCw,
  Search,
  ShieldAlert,
  Smartphone,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { useStore } from '../store';
import { normalizeUrl, searchUrl } from '../url';

const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let nativeLane = Promise.resolve();

function runNative(command, args = {}) {
  const next = nativeLane.catch(() => {}).then(() => invoke(command, args));
  nativeLane = next;
  return next;
}

function uaFor(mode) {
  return mode === 'desktop' ? DESKTOP_UA : MOBILE_UA;
}

function completeDotCom(value) {
  const address = String(value || '').trim();
  if (!address || /\s/.test(address)) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) return null;
  if (address.includes('.') || address.includes('/') || address.includes(':')) return null;
  return `https://www.${address}.com`;
}

function tabLabel(tab) {
  if (tab.url) {
    try { return new URL(tab.url).hostname || tab.title || tab.url; } catch { /* keep */ }
  }
  return tab.title && tab.title !== tab.url ? tab.title : '新标签页';
}

export default function BrowserPanel({ onClose }) {
  const tabs = useStore((s) => s.browserTabs);
  const activeId = useStore((s) => s.browserActiveTab);
  const setBrowserActive = useStore((s) => s.setBrowserActive);
  const setBrowserZoom = useStore((s) => s.setBrowserZoom);
  const createBrowserTab = useStore((s) => s.createBrowserTab);
  const closeBrowserTab = useStore((s) => s.closeBrowserTab);
  const reopenBrowserTab = useStore((s) => s.reopenBrowserTab);
  const navigateBrowserTab = useStore((s) => s.navigateBrowserTab);
  const browserHistory = useStore((s) => s.browserHistory);
  const setBrowserOpen = useStore((s) => s.setBrowserOpen);
  const uaMode = useStore((s) => s.browserUA) || 'mobile';
  const browserAdblock = useStore((s) => s.browserAdblock);
  const setBrowserUA = useStore((s) => s.setBrowserUA);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const dialogs = useStore((s) => s.dialogs);
  const extensionDialog = useStore((s) => s.extensionDialog);
  const active = tabs.find((tab) => tab.id === activeId) || tabs[0] || null;
  const current = active?.url || '';
  const index = active?.index ?? -1;
  const canBack = Boolean(active && index > 0);
  const canForward = Boolean(active && index < active.history.length - 1);
  const zoom = active?.zoom || 1;
  const statusUrl = current ? current.replace(/^https?:\/\//i, '') : '';
  const modalOpen = Boolean(settingsOpen || extensionDialog || dialogs.length);
  const [input, setInput] = useState(current);
  const [frameSrc, setFrameSrc] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [frameNotice, setFrameNotice] = useState(null);
  const [nativeReady, setNativeReady] = useState(false);
  const [nativeError, setNativeError] = useState('');
  const [viewport, setViewport] = useState(null);
  const [download, setDownload] = useState(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [findStatus, setFindStatus] = useState('');
  const findRef = useRef(null);
  const downloadActive = download?.state === 'started';
  const downloadDone = download?.state === 'finished';
  const externalNavRef = useRef(false);
  const frameRef = useRef(null);
  const nativeSlotRef = useRef(null);
  const inputRef = useRef(null);
  const boundsTimer = useRef(0);

  const resolveFrame = async (next) => {
    if (!next.startsWith('file://')) return next;
    const path = decodeURIComponent(next.replace(/^file:\/\/\/?/, ''));
    const result = await invoke('preview_file', { path, maxBytes: 8 * 1024 * 1024 });
    if (result.kind === 'data') return `data:${result.mime};base64,${result.data}`;
    const text = result.text || '';
    const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return `data:text/html;charset=utf-8,${encodeURIComponent(`<pre style="white-space:pre-wrap;word-break:break-word;font:12px/1.5 ui-monospace,monospace;padding:12px;color:#222">${escaped}</pre>`)}`;
  };

  const nativeBounds = () => {
    const element = nativeSlotRef.current;
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.max(40, Math.round(rect.width)),
      height: Math.max(60, Math.round(rect.height)),
    };
  };

  const syncNativeBounds = () => {
    window.clearTimeout(boundsTimer.current);
    boundsTimer.current = window.setTimeout(() => {
      const bounds = nativeBounds();
      if (!bounds) return;
      setViewport((previous) => (
        previous && previous.width === bounds.width && previous.height === bounds.height
          ? previous
          : { width: bounds.width, height: bounds.height }
      ));
      runNative('browser_native_bounds', bounds).catch(() => {});
    }, 60);
  };

  useEffect(() => {
    setInput(current);
    setError('');
    setFrameNotice(null);
    setNativeError('');
    if (!current) {
      setFrameSrc('');
      setLoading(false);
      setNativeReady(false);
      runNative('browser_native_hide').catch(() => {});
      return;
    }
    let cancelled = false;
    if (!externalNavRef.current) setLoading(true);
    resolveFrame(current)
      .then((src) => { if (!cancelled) setFrameSrc(src); })
      .catch((err) => {
        if (!cancelled) {
          setError(String(err?.message || err));
          setFrameSrc('');
          setLoading(false);
        }
      });
    return () => { cancelled = true; };
  }, [active?.id, current]);

  useEffect(() => {
    if (!current || !/^https?:\/\//i.test(current)) {
      setNativeReady(false);
      return undefined;
    }
    if (externalNavRef.current) {
      externalNavRef.current = false;
      return undefined;
    }
    let cancelled = false;
    setNativeReady(false);
    const open = () => {
      if (cancelled) return;
      const bounds = nativeBounds();
      if (!bounds) return;
      runNative('browser_native_open', {
        url: current,
        ua: uaFor(uaMode),
        adblock: Boolean(browserAdblock),
        ...bounds,
      }).then((result) => {
        if (!cancelled) {
          setNativeReady(true);
          setNativeError('');
          if (result?.reused && !result?.navigated) setLoading(false);
          window.setTimeout(() => {
            if (!cancelled) setLoading(false);
          }, 12000);
        }
      }).catch((err) => {
        if (!cancelled) {
          setNativeReady(false);
          setNativeError(String(err?.message || err));
        }
      });
    };
    const frame = requestAnimationFrame(open);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [current, uaMode, active?.id, browserAdblock]);

  useEffect(() => {
    if (!nativeReady) return undefined;
    const element = nativeSlotRef.current;
    if (!element) return undefined;
    let frame = 0;
    const send = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(syncNativeBounds);
    };
    const observer = new ResizeObserver(send);
    observer.observe(element);
    window.addEventListener('resize', send);
    send();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', send);
      window.cancelAnimationFrame(frame);
    };
  }, [nativeReady, active?.id]);

  useEffect(() => {
    if (nativeReady) runNative('browser_native_zoom', { scale: zoom }).catch(() => {});
  }, [nativeReady, zoom]);

  useEffect(() => {
    if (!nativeReady) return;
    runNative(modalOpen ? 'browser_native_hide' : 'browser_native_show').catch(() => {});
  }, [nativeReady, modalOpen]);

  useEffect(() => () => {
    runNative('browser_native_hide').catch(() => {});
  }, []);

  useEffect(() => {
    if (!active && tabs[0]) setBrowserActive(tabs[0].id);
  }, [active, tabs, setBrowserActive]);

  useEffect(() => {
    if (!activeId) return undefined;
    let disposed = false;
    let unlisten = null;
    listen('native-browser-url', (event) => {
      const url = String(event.payload || '');
      if (!url) return;
      const st = useStore.getState();
      const tab = st.browserTabs.find((item) => item.id === activeId);
      if (!tab) return;
      if (tab.url === url) {
        if (document.activeElement !== inputRef.current) setInput(url);
        return;
      }
      externalNavRef.current = true;
      setNativeReady(true);
      setNativeError('');
      if (document.activeElement !== inputRef.current) setInput(url);
      st.recordNativeBrowserUrl(activeId, url);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    }).catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, [activeId]);

  useEffect(() => {
    let disposed = false;
    let unlisten = null;
    listen('native-browser-shortcut', (event) => {
      const payload = event.payload || {};
      if (!payload.key) return;
      window.dispatchEvent(new KeyboardEvent('keydown', {
        key: payload.key,
        ctrlKey: Boolean(payload.ctrl),
        altKey: Boolean(payload.alt),
        shiftKey: Boolean(payload.shift),
        bubbles: true,
        cancelable: true,
      }));
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    }).catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten = null;
    listen('native-browser-download', (event) => {
      const payload = event.payload || {};
      if (payload.state === 'started') {
        setDownload(payload);
      } else if (payload.state === 'finished') {
        setDownload(payload);
        window.setTimeout(() => {
          setDownload((currentDownload) => (
            currentDownload && currentDownload.path === payload.path && currentDownload.state === 'finished'
              ? null
              : currentDownload
          ));
        }, 8000);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    }).catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten = null;
    listen('native-browser-load', (event) => {
      const payload = event.payload || {};
      if (payload.event === 'started') {
        setLoading(true);
      } else if (payload.event === 'finished') {
        setLoading(false);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    }).catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  const navigate = (raw, inNewTab = false, dotCom = false) => {
    const value = String(raw || '').trim();
    if (!value) return;
    const completed = dotCom ? completeDotCom(value) : null;
    const next = completed || normalizeUrl(value) || searchUrl(value);
    if (!next) {
      setError('请输入有效地址');
      return;
    }
    setError('');
    setInput(next);
    if (inNewTab || !active) {
      createBrowserTab(next, true);
      setLoading(true);
    } else {
      navigateBrowserTab(active.id, next);
    }
  };

  const focusAddress = (searchMode = false) => {
    const field = inputRef.current;
    if (!field) return;
    field.focus();
    if (searchMode && !field.value.trim()) setInput('? ');
    else field.select();
  };

  const zoomBy = (delta) => {
    if (!active) return;
    setBrowserZoom(active.id, Math.round((zoom + delta) * 10) / 10);
  };

  const resetZoom = () => {
    if (active) setBrowserZoom(active.id, 1);
  };

  const reload = (hard = false) => {
    if (!current) return;
    setError('');
    setLoading(true);
    if (nativeReady) {
      runNative('browser_native_eval', { script: hard ? 'location.href = location.href' : 'location.reload()' })
        .catch((err) => { setError(String(err?.message || err)); setLoading(false); });
      return;
    }
    if (current.startsWith('file://')) {
      resolveFrame(current)
        .then(setFrameSrc)
        .catch((err) => { setError(String(err?.message || err)); setLoading(false); });
      return;
    }
    const frame = frameRef.current;
    if (!frame) return;
    frame.src = 'about:blank';
    requestAnimationFrame(() => { frame.src = current; });
  };

  const back = () => {
    if (canBack) browserHistory(active.id, -1);
    else if (nativeReady) runNative('browser_native_eval', { script: 'history.back()' }).catch(() => {});
  };
  const forward = () => {
    if (canForward) browserHistory(active.id, 1);
    else if (nativeReady) runNative('browser_native_eval', { script: 'history.forward()' }).catch(() => {});
  };

  const newTab = () => {
    createBrowserTab('', true);
    setTimeout(() => inputRef.current?.focus(), 30);
  };

  const closeTab = (id = active?.id) => {
    if (!id) return;
    closeBrowserTab(id);
  };

  const closePanel = () => {
    if (onClose) onClose();
    else setBrowserOpen(false);
  };

  const toggleUA = () => {
    setBrowserUA(uaMode === 'mobile' ? 'desktop' : 'mobile');
  };

  const openDownloads = async () => {
    try {
      if (downloadDone && download?.path) {
        await invoke('reveal_path', { path: download.path });
        return;
      }
      const home = await invoke('home_dir');
      await invoke('open_path', { path: `${home}\\Downloads` });
    } catch (err) {
      useStore.getState().addLog({ stream: 'ui', line: `打开下载位置失败：${err?.message || err}` });
    }
  };

  const openFind = () => {
    setFindOpen(true);
    setFindStatus('');
    window.setTimeout(() => {
      findRef.current?.focus();
      findRef.current?.select();
    }, 20);
  };

  const runFind = (backwards = false) => {
    const query = findText.trim();
    if (!query) return;
    if (nativeReady) {
      const script = `window.find(${JSON.stringify(query)}, false, ${backwards ? 'true' : 'false'}, true, false, true, false)`;
      runNative('browser_native_eval', { script })
        .then(() => setFindStatus(backwards ? '已查找上一个' : '已查找下一个'))
        .catch((err) => setFindStatus(String(err?.message || err)));
      return;
    }
    try {
      const result = frameRef.current?.contentWindow?.find?.(query, false, backwards, true, false, true, false);
      setFindStatus(result ? '已定位' : '没有更多匹配');
    } catch {
      setFindStatus('当前页面不支持页内查找');
    }
  };

  useEffect(() => {
    const onKey = (event) => {
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      const typing = event.target instanceof HTMLElement
        && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA' || event.target.isContentEditable);

      if (event.key === 'F6' || (event.altKey && !event.shiftKey && key === 'd') || (mod && !event.shiftKey && key === 'l')) {
        event.preventDefault();
        focusAddress();
      } else if (mod && !event.shiftKey && (key === 'k' || key === 'e')) {
        event.preventDefault();
        focusAddress(true);
      } else if (mod && !event.shiftKey && key === 't') {
        event.preventDefault();
        newTab();
      } else if (mod && event.shiftKey && key === 't') {
        event.preventDefault();
        reopenBrowserTab();
      } else if (mod && !event.shiftKey && key === 'w') {
        event.preventDefault();
        if (active) closeTab(active.id);
      } else if ((mod && key === 'r') || event.key === 'F5') {
        event.preventDefault();
        reload(event.shiftKey || (mod && event.key === 'F5'));
      } else if (event.key === 'F3') {
        event.preventDefault();
        if (findOpen) runFind(event.shiftKey);
        else openFind();
      } else if (findOpen && mod && key === 'g') {
        event.preventDefault();
        runFind(event.shiftKey);
      } else if (event.key === 'Escape' && findOpen) {
        event.preventDefault();
        setFindOpen(false);
        setFindStatus('');
      } else if (mod && !event.shiftKey && key === 'f') {
        event.preventDefault();
        openFind();
      } else if (mod && !event.shiftKey && key === 'j') {
        event.preventDefault();
        openDownloads();
      } else if (mod && !event.shiftKey && key === 'p') {
        event.preventDefault();
        if (nativeReady) runNative('browser_native_eval', { script: 'window.print()' }).catch(() => {});
      } else if (mod && (key === '+' || key === '=')) {
        event.preventDefault();
        zoomBy(0.1);
      } else if (mod && key === '-') {
        event.preventDefault();
        zoomBy(-0.1);
      } else if (mod && key === '0') {
        event.preventDefault();
        resetZoom();
      } else if (mod && key === 'tab') {
        event.preventDefault();
        if (tabs.length < 2) return;
        const currentIndex = tabs.findIndex((tab) => tab.id === active?.id);
        const delta = event.shiftKey ? -1 : 1;
        const next = tabs[(currentIndex + delta + tabs.length) % tabs.length];
        if (next) setBrowserActive(next.id);
      } else if (mod && (event.key === 'PageDown' || event.key === 'PageUp')) {
        event.preventDefault();
        if (tabs.length < 2) return;
        const currentIndex = tabs.findIndex((tab) => tab.id === active?.id);
        const delta = event.key === 'PageDown' ? 1 : -1;
        const next = tabs[(currentIndex + delta + tabs.length) % tabs.length];
        if (next) setBrowserActive(next.id);
      } else if (event.altKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        back();
      } else if (event.altKey && event.key === 'ArrowRight') {
        event.preventDefault();
        forward();
      } else if (mod && /^[1-9]$/.test(key)) {
        event.preventDefault();
        const next = key === '9' ? tabs[tabs.length - 1] : tabs[Number(key) - 1];
        if (next) setBrowserActive(next.id);
      } else if (!typing && !event.altKey && !event.shiftKey && event.key === 'Backspace') {
        event.preventDefault();
        back();
      } else if (!typing && event.shiftKey && event.key === 'Backspace') {
        event.preventDefault();
        forward();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active, tabs, canBack, canForward, current, frameSrc, nativeReady, findOpen, findText]);


  return (
    <div className="browser-panel">
      <div className="browser-tabs">
        <button className="browser-tab-files" title="文件工具" onClick={closePanel}>
          <Monitor size={14} />
        </button>
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`browser-tab ${tab.id === active?.id ? 'active' : ''}`}
            title={tab.url || tabLabel(tab)}
            onClick={() => setBrowserActive(tab.id)}
          >
            <span className="browser-tab-favicon"><Globe size={11} /></span>
            <span className="browser-tab-title">{tabLabel(tab)}</span>
            <button
              className="browser-tab-close"
              title="关闭标签页 (Ctrl+W)"
              onClick={(event) => { event.stopPropagation(); closeTab(tab.id); }}
            >
              <X size={10} />
            </button>
          </div>
        ))}
        <button className="browser-tab-add" title="新建标签页 (Ctrl+T)" onClick={newTab}><Plus size={13} /></button>
      </div>
      <div className="browser-bar">
        <button className="browser-icon" title="后退 (Alt+← / Backspace)" onClick={back} disabled={!canBack && !nativeReady}><ArrowLeft size={13} /></button>
        <button className="browser-icon" title="前进 (Alt+→ / Shift+Backspace)" onClick={forward} disabled={!canForward && !nativeReady}><ArrowRight size={13} /></button>
        <button className="browser-icon" title="刷新 (Ctrl+R / F5；Shift 强制)" onClick={() => reload(false)} disabled={!current}>
          {loading ? <Loader2 size={13} className="spin" /> : <RotateCw size={13} />}
        </button>
        <form
          className="browser-address"
          onSubmit={(event) => {
            event.preventDefault();
            navigate(input);
          }}
        >
          <Globe size={12} />
          <input
            ref={inputRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              if (event.altKey) {
                event.preventDefault();
                navigate(input, true, event.ctrlKey || event.metaKey);
              } else if (event.ctrlKey || event.metaKey) {
                event.preventDefault();
                navigate(input, event.shiftKey, true);
              }
            }}
            placeholder="输入网址或搜索，Ctrl+Enter 补全 .com"
            spellCheck={false}
          />
        </form>
        <button
          className={`browser-icon browser-ua ${uaMode === 'mobile' ? 'active' : ''}`}
          title={`UA：${uaMode === 'mobile' ? '手机竖排' : '桌面'}（点击切换）`}
          aria-label="切换浏览器 UA"
          onClick={toggleUA}
        >
          {uaMode === 'mobile' ? <Monitor size={14} /> : <Smartphone size={14} />}
        </button>
        <button className="browser-icon" title="在系统浏览器打开" disabled={!current} onClick={() => current && invoke('open_path', { path: current }).catch(() => {})}><ExternalLink size={13} /></button>
      </div>
      {findOpen ? (
        <div className="browser-findbar">
          <Search size={12} />
          <input
            ref={findRef}
            value={findText}
            onChange={(event) => { setFindText(event.target.value); setFindStatus(''); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                runFind(event.shiftKey);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                setFindOpen(false);
                setFindStatus('');
              }
            }}
            placeholder="在页面中查找"
            spellCheck={false}
          />
          <span className="browser-find-status">{findStatus}</span>
          <button onClick={() => runFind(true)} title="上一个 (Shift+Enter)"><ChevronUp size={12} /></button>
          <button onClick={() => runFind(false)} title="下一个 (Enter)"><ChevronDown size={12} /></button>
          <button onClick={() => { setFindOpen(false); setFindStatus(''); }} title="关闭 (Esc)"><X size={12} /></button>
        </div>
      ) : null}
      {error ? <div className="browser-error">{error}</div> : null}
      {active ? (
        <>
        <div className="browser-frame-wrap">
          <div ref={nativeSlotRef} className="browser-native-slot" />
          {!nativeReady && current ? (
            nativeError ? (
              frameNotice ? (
                <div className="browser-blocked">
                  <ShieldAlert size={26} />
                  <strong>该网站禁止嵌入</strong>
                  <span>{frameNotice}</span>
                  <span className="browser-blocked-host">{current}</span>
                  <div className="browser-blocked-actions">
                    <button className="btn secondary" onClick={() => invoke('open_path', { path: current }).catch(() => {})}>
                      <ExternalLink size={13} /> 在系统浏览器打开
                    </button>
                    <button className="btn ghost" onClick={() => setFrameNotice(null)}>仍然尝试嵌入</button>
                  </div>
                </div>
              ) : (
                <iframe
                  ref={frameRef}
                  className="browser-frame"
                  src={frameSrc}
                  title={active.title || '浏览器'}
                  sandbox="allow-forms allow-scripts allow-same-origin allow-popups"
                  onLoad={() => setLoading(false)}
                  style={{
                    width: `${100 / zoom}%`,
                    height: `${100 / zoom}%`,
                    transform: `scale(${zoom})`,
                    transformOrigin: '0 0',
                  }}
                />
              )
            ) : /^https?:\/\//i.test(current) ? (
              <div className="browser-starting">
                <Loader2 size={16} className="spin" />
                <span>正在启动浏览器…</span>
              </div>
            ) : (
              <iframe
                ref={frameRef}
                className="browser-frame"
                src={frameSrc}
                title={active.title || '浏览器'}
                sandbox="allow-forms allow-scripts allow-same-origin allow-popups"
                onLoad={() => setLoading(false)}
                style={{
                  width: `${100 / zoom}%`,
                  height: `${100 / zoom}%`,
                  transform: `scale(${zoom})`,
                  transformOrigin: '0 0',
                }}
              />
            )
          ) : null}
          {!nativeReady && !current ? (
            <div className="browser-empty">
              <Globe size={24} />
              <strong>新标签页</strong>
              <span>输入地址；默认使用手机竖排 UA，可在地址栏右侧切换桌面 UA。</span>
              <div className="browser-quick">
                <button onClick={() => navigate('http://localhost:1420')}>localhost:1420</button>
                <button onClick={() => navigate('http://localhost:5173')}>localhost:5173</button>
                <button onClick={() => navigate('https://example.com')}>example.com</button>
              </div>
              <span className="browser-shortcuts-hint">
                Ctrl+T 新标签页 · Ctrl+W 关闭 · Ctrl+Shift+T 恢复 · Ctrl+Tab 切换<br />
                Ctrl+L / Alt+D / F6 地址栏 · Ctrl+K/E 搜索 · Ctrl+R/F5 刷新 · Shift 强制<br />
                Ctrl+F 查找 · Ctrl+J 下载 · Ctrl+± 缩放 · Ctrl+0 重置 · Ctrl+Enter .com · Alt+Enter 新标签页
              </span>
            </div>
          ) : null}
          {nativeError && !nativeReady ? <div className="browser-native-error">原生浏览器不可用，已回退：{nativeError}</div> : null}
        </div>
        <div className="browser-statusbar">
          <span className={`browser-status-dot ${loading ? 'loading' : ''}`} />
          <span className="browser-status-text">{loading ? '正在加载…' : '已加载'}</span>
          {viewport ? <span className="browser-status-viewport">{viewport.width}×{viewport.height}</span> : null}
          <div className="browser-status-middle">
            {downloadActive ? (
              <>
                <span className="browser-download-name" title={download.name}>{download.name}</span>
                <span className="browser-download-track"><span className="browser-download-fill" /></span>
                <span className="browser-download-state">下载中</span>
              </>
            ) : downloadDone ? (
              <>
                <Check size={10} className="browser-download-check" />
                <span className="browser-download-name" title={download.name}>{download.name}</span>
                <button className="browser-download-state browser-download-open" onClick={openDownloads} title="打开文件夹并选中已下载文件">
                  {download.success ? '已下载' : '下载失败'}
                </button>
              </>
            ) : (
              <span className="browser-status-host" title={current}>{statusUrl}</span>
            )}
          </div>
          <div className="browser-status-actions">
            <span className="browser-size-label">页面</span>
            <button onClick={() => zoomBy(-0.1)} title="缩小 (Ctrl+-)"><Minus size={11} /></button>
            <button className="browser-size-value" onClick={resetZoom} title="重置为 100% (Ctrl+0)">{Math.round(zoom * 100)}%</button>
            <button onClick={() => zoomBy(0.1)} title="放大 (Ctrl+=)"><Plus size={11} /></button>
            <span className="browser-status-sep" />
            <button className={`browser-download ${downloadActive ? 'is-downloading' : ''}`} onClick={openDownloads} title={downloadActive ? `正在下载：${download.name}` : downloadDone ? (download.path ? '打开文件夹并选中已下载文件' : '打开下载目录') : '打开下载目录'}>
              {downloadActive ? <span className="browser-download-ring" /> : downloadDone ? <Check size={11} /> : <Download size={11} />}
              <span>{downloadActive ? '下载中' : downloadDone ? '已下载' : '下载'}</span>
            </button>
          </div>
        </div>
        </>
      ) : (
        <div className="browser-empty">
          <Globe size={24} />
          <strong>没有打开的标签页</strong>
          <button className="btn secondary" onClick={newTab}>新建标签页</button>
        </div>
      )}
    </div>
  );
}
