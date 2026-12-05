import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { MessageSquare, Plus, Send, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import { buildPayload } from '../messaging';
import PageShell from './PageShell';

const PRESETS = {
  'Telegram Bot': 'https://api.telegram.org/bot<TOKEN>/sendMessage',
  'Discord Webhook': 'https://discord.com/api/webhooks/<ID>/<TOKEN>',
  'Slack Webhook': 'https://hooks.slack.com/services/<...>',
  '企业微信机器人': 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=<KEY>',
  '飞书机器人': 'https://open.feishu.cn/open-apis/bot/v2/hook/<TOKEN>',
  '自定义 Webhook': 'https://example.com/hook',
};

export default function MessagingPage() {
  const setStoreTargets = useStore((s) => s.setMessagingTargets);
  const [targets, setTargets] = useState([]);
  const [form, setForm] = useState({ name: '', type: '自定义 Webhook', url: '', chatId: '' });
  const [editing, setEditing] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const settings = await invoke('read_settings');
      const list = settings?.messaging?.targets || [];
      setTargets(list);
      setStoreTargets(list);
    } catch (err) {
      setStatus(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const persist = async (list) => {
    const settings = await invoke('read_settings');
    await invoke('save_settings', { settings: { ...settings, messaging: { targets: list } } });
    setTargets(list);
    setStoreTargets(list);
    window.dispatchEvent(new CustomEvent('messaging-updated'));
  };

  const addTarget = async () => {
    if (!form.name.trim() || !form.url.trim()) {
      setStatus('名称和 Webhook URL 不能为空');
      return;
    }
    if (form.type === 'Telegram Bot' && !form.chatId.trim()) {
      setStatus('Telegram Bot 需要 Chat ID');
      return;
    }
    if (!/^https?:\/\//i.test(form.url.trim())) {
      setStatus('Webhook 必须以 http:// 或 https:// 开头');
      return;
    }
    const item = {
      id: editing || `msg_${Date.now().toString(36)}`,
      name: form.name.trim(),
      type: form.type,
      url: form.url.trim(),
      chatId: (form.chatId || '').trim(),
      enabled: true,
    };
    const next = editing ? targets.map((t) => (t.id === editing ? { ...t, ...item } : t)) : [...targets, item];
    try {
      await persist(next);
      setForm({ name: '', type: '自定义 Webhook', url: '', chatId: '' });
      setEditing(null);
      setStatus('已保存');
    } catch (err) {
      setStatus(`保存失败：${err?.message || err}`);
    }
  };

  const toggle = async (id) => {
    const next = targets.map((t) => (t.id === id ? { ...t, enabled: !t.enabled } : t));
    await persist(next);
  };

  const remove = async (id) => {
    await persist(targets.filter((t) => t.id !== id));
  };

  const test = async (target) => {
    setBusy(true);
    setStatus(`正在发送到 ${target.name}…`);
    try {
      const result = await invoke('http_post_json', {
        url: target.url,
        payload: buildPayload(target, 'PI Agent 测试消息', {
          source: 'pi-agent',
          timestamp: new Date().toISOString(),
        }),
      });
      setStatus(result?.ok ? `发送成功（HTTP ${result.code ?? 200}）` : `发送失败：${result?.stderr || result?.stdout || '未知错误'}`);
    } catch (err) {
      setStatus(`发送失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (target) => {
    setEditing(target.id);
    setForm({ name: target.name, type: target.type, url: target.url, chatId: target.chatId || '' });
    setStatus('');
  };

  return (
    <PageShell
      title="消息平台"
      subtitle="把会话的最终回复转发到 Webhook。官方 pi 本身是本地 CLI，不内置消息网关。"
      actions={<button className="btn secondary" onClick={load} disabled={loading}>刷新</button>}
    >
      {status ? <div className="page-hint status-line">{status}</div> : null}
      <div className="messaging-layout">
        <div className="setting-card">
          <div className="setting-card-head">
            <div>
              <strong>{editing ? '编辑 Webhook' : '添加 Webhook'}</strong>
              <p>支持 Telegram、Discord、Slack、企业微信、飞书或任意接收 JSON 的地址。</p>
            </div>
            <MessageSquare size={16} />
          </div>
          <label className="field-label">名称</label>
          <input className="field-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：团队群" />
          <label className="field-label">平台</label>
          <select className="field-input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value, url: PRESETS[e.target.value] || form.url })}>
            {Object.keys(PRESETS).map((name) => <option key={name}>{name}</option>)}
          </select>
          <label className="field-label">Webhook URL</label>
          <input className="field-input mono" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder={PRESETS[form.type]} spellCheck={false} />
          {form.type === 'Telegram Bot' ? (
            <>
              <label className="field-label">Chat ID</label>
              <input className="field-input mono" value={form.chatId} onChange={(e) => setForm({ ...form, chatId: e.target.value })} placeholder="例如：-1001234567890" spellCheck={false} />
            </>
          ) : null}
          <div className="form-actions">
            <button className="btn primary" onClick={addTarget}><Plus size={13} /> {editing ? '保存' : '添加'}</button>
            {editing ? <button className="btn secondary" onClick={() => { setEditing(null); setForm({ name: '', type: '自定义 Webhook', url: '', chatId: '' }); }}>取消</button> : null}
          </div>
          <div className="page-hint">转发内容按平台适配：Telegram 使用 <code>chat_id + text</code>，Discord 使用 <code>content</code>，Slack 使用 <code>text</code>，企业微信使用 <code>msgtype + text.content</code>，飞书使用 <code>msg_type + content.text</code>；不会发送工具输出或图片。</div>
        </div>

        <div className="messaging-list">
          {targets.map((target) => (
            <div key={target.id} className="setting-card msg-card">
              <div className="msg-card-head">
                <div>
                  <strong>{target.name}</strong>
                  <span className="pill">{target.type}</span>
                </div>
                <label className="switch">
                  <input type="checkbox" checked={!!target.enabled} onChange={() => toggle(target.id)} />
                  <span />
                </label>
              </div>
              <code className="msg-url">{target.url}</code>
              <div className="msg-actions">
                <button className="btn secondary" onClick={() => test(target)} disabled={busy}><Send size={12} /> 测试</button>
                <button className="btn secondary" onClick={() => startEdit(target)}>编辑</button>
                <button className="btn danger" onClick={() => remove(target.id)}><Trash2 size={12} /> 删除</button>
              </div>
            </div>
          ))}
          {!targets.length && !loading ? <div className="page-empty">还没有消息平台。添加一个 Webhook 后，会话结束会自动转发最终回复。</div> : null}
        </div>
      </div>
    </PageShell>
  );
}
