import { invoke } from '@tauri-apps/api/core';

let seq = 0;
const pending = new Map();

export function fire(cmd) {
  return invoke('rpi_send', { cmd });
}

export function request(type, params = {}, timeoutMs = 60000) {
  const id = `ui-${Date.now()}-${++seq}`;
  const cmd = { type, id, ...params };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`pi 请求超时：${type}`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    invoke('rpi_send', { cmd }).catch((err) => {
      clearTimeout(timer);
      pending.delete(id);
      reject(err);
    });
  });
}

export function handleResponse(ev) {
  if (ev?.type !== 'response' || !ev.id) return false;
  const waiter = pending.get(ev.id);
  if (!waiter) return false;
  clearTimeout(waiter.timer);
  pending.delete(ev.id);
  if (ev.success === false || ev.status === 'error') {
    waiter.reject(new Error(ev.error || 'pi 命令失败'));
  } else {
    waiter.resolve(ev.data ?? ev.result ?? null);
  }
  return true;
}

export function rejectAll(reason) {
  for (const [, waiter] of pending) {
    clearTimeout(waiter.timer);
    waiter.reject(new Error(reason));
  }
  pending.clear();
}

export const start = (sessionId, model, workspace, forkFrom = null) => invoke('rpi_start', { sessionId, model, workspace, forkFrom });
export const stop = () => invoke('rpi_stop');
export const info = () => invoke('rpi_info');
export const readSettings = () => invoke('read_settings');
export const saveSettings = (settings) => invoke('save_settings', { settings });
