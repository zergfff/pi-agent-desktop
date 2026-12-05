import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { RotateCw, Trash2 } from 'lucide-react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';

export default function TerminalPanel({ workspace }) {
  const hostRef = useRef(null);
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const [error, setError] = useState('');
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    let disposed = false;
    const term = new Terminal({
      cursorBlink: true,
      convertEol: false,
      fontSize: 11,
      lineHeight: 1.25,
      fontFamily: "'JetBrains Mono', 'Cascadia Mono', Consolas, monospace",
      theme: {
        background: '#0f1115',
        foreground: '#c8ccd2',
        cursor: '#8aa8ee',
        selectionBackground: '#33405a',
        black: '#0f1115',
        brightBlack: '#6f737a',
        blue: '#6287f6',
        brightBlue: '#8aa8ee',
        cyan: '#58c4c4',
        green: '#8bd17c',
        red: '#f85149',
        yellow: '#d7ba7d',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;

    const disposers = [];
    (async () => {
      try {
        disposers.push(await listen('pty-output', (event) => {
          if (!disposed) term.write(String(event.payload || ''));
        }));
        disposers.push(await listen('pty-exit', () => {
          if (!disposed) term.write('\r\n\x1b[33m[终端已退出]\x1b[0m\r\n');
        }));
        await invoke('pty_start', {
          workspace: workspace || undefined,
          cols: term.cols,
          rows: term.rows,
        });
      } catch (err) {
        if (!disposed) setError(String(err?.message || err));
      }
    })();

    const onData = term.onData((data) => {
      invoke('pty_write', { data }).catch(() => {});
    });
    const onResize = term.onResize(({ cols, rows }) => {
      invoke('pty_resize', { cols, rows }).catch(() => {});
    });
    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        // xterm may be between frames
      }
    });
    observer.observe(host);

    return () => {
      disposed = true;
      observer.disconnect();
      onData.dispose();
      onResize.dispose();
      disposers.forEach((fn) => fn());
      term.dispose();
      termRef.current = null;
      invoke('pty_stop').catch(() => {});
    };
  }, [workspace, generation]);

  return (
    <div className="pty-wrap">
      <div className="pty-host" ref={hostRef} />
      {error ? <div className="pty-error">{error}</div> : null}
      <div className="pty-actions">
        <button title="清屏" onClick={() => termRef.current?.clear()}><Trash2 size={11} /></button>
        <button title="重启终端" onClick={() => setGeneration((n) => n + 1)}><RotateCw size={11} /></button>
      </div>
    </div>
  );
}
