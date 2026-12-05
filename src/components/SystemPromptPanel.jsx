import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { FileText, FolderOpen, RotateCw, Save } from 'lucide-react';

const EMPTY = { text: '', path: '', exists: false };

export default function SystemPromptPanel({ onRestart }) {
  const [system, setSystem] = useState(EMPTY);
  const [append, setAppend] = useState(EMPTY);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const [sys, app] = await Promise.all([
        invoke('read_pi_prompt', { kind: 'system' }),
        invoke('read_pi_prompt', { kind: 'append' }),
      ]);
      setSystem({ text: sys?.text || '', path: sys?.path || '', exists: Boolean(sys?.exists) });
      setAppend({ text: app?.text || '', path: app?.path || '', exists: Boolean(app?.exists) });
    } catch (err) {
      setStatus(`读取系统提示词失败：${err?.message || err}`);
    }
  };

  useEffect(() => { load(); }, []);

  const saveOne = async (kind, value) => {
    setBusy(true);
    setStatus('');
    try {
      await invoke('save_pi_prompt', { kind, text: value.text || '' });
      setStatus(`${kind === 'system' ? 'SYSTEM.md' : 'APPEND_SYSTEM.md'} 已保存；重启 pi 后生效。`);
      await load();
    } catch (err) {
      setStatus(`保存失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const saveBothAndRestart = async () => {
    setBusy(true);
    setStatus('');
    try {
      await invoke('save_pi_prompt', { kind: 'system', text: system.text || '' });
      await invoke('save_pi_prompt', { kind: 'append', text: append.text || '' });
      setStatus('已保存，正在重启 pi…');
      onRestart?.();
    } catch (err) {
      setStatus(`保存失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sysprompt-panel">
      <div className="settings-hint">
        <code>SYSTEM.md</code> 会替换 pi 的默认系统提示词；<code>APPEND_SYSTEM.md</code> 会在默认提示词后追加。桌面宿主仍会追加自己的浏览器、人格和记忆说明。修改后需要重启 pi。
      </div>
      <label className="settings-field">
        <span>SYSTEM.md（替换默认提示词，谨慎使用）</span>
        <textarea
          className="settings-json settings-memory"
          value={system.text}
          onChange={(e) => setSystem({ ...system, text: e.target.value })}
          placeholder="留空 = 使用 pi 默认系统提示词。"
          spellCheck={false}
        />
      </label>
      <div className="settings-actions">
        <button className="btn primary" onClick={() => saveOne('system', system)} disabled={busy}><Save size={13} /> 保存 SYSTEM.md</button>
        <button className="btn ghost" onClick={() => system.path && invoke('open_path', { path: system.path }).catch(() => {})} disabled={!system.path}><FolderOpen size={13} /> 打开文件</button>
      </div>
      <label className="settings-field">
        <span>APPEND_SYSTEM.md（追加提示词）</span>
        <textarea
          className="settings-json settings-memory"
          value={append.text}
          onChange={(e) => setAppend({ ...append, text: e.target.value })}
          placeholder="例如：始终用简体中文回答；修改文件前先说明计划。"
          spellCheck={false}
        />
      </label>
      <div className="settings-actions">
        <button className="btn primary" onClick={() => saveOne('append', append)} disabled={busy}><Save size={13} /> 保存 APPEND_SYSTEM.md</button>
        <button className="btn secondary" onClick={saveBothAndRestart} disabled={busy}><RotateCw size={13} /> 保存并重启 pi</button>
        <button className="btn ghost" onClick={() => append.path && invoke('open_path', { path: append.path }).catch(() => {})} disabled={!append.path}><FileText size={13} /> 打开文件</button>
      </div>
      <div className="settings-row">
        <span>目录</span>
        <code className="wrap">{system.path ? system.path.replace(/[\\/][^\\/]+$/, '') : '读取中…'}</code>
      </div>
      {status ? <div className="settings-msg">{status}</div> : null}
    </div>
  );
}
