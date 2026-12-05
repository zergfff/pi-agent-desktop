import { invoke } from '@tauri-apps/api/core';
import { useStore } from './store';

const RUNNING = new Set();
let timer = null;

export async function readJobs() {
  const settings = await invoke('read_settings');
  return { settings, jobs: Array.isArray(settings?.cronJobs) ? settings.cronJobs : [] };
}

async function saveJobs(jobs) {
  const { settings } = await readJobs();
  await invoke('save_settings', { settings: { ...settings, cronJobs: jobs } });
}

function dailyTarget(job, now) {
  const [h, m] = String(job.schedule?.time || '09:00').split(':').map(Number);
  const target = new Date(now);
  target.setHours(Number.isFinite(h) ? h : 9, Number.isFinite(m) ? m : 0, 0, 0);
  return target.getTime();
}

export function isDue(job, now = Date.now()) {
  if (!job.enabled) return false;
  const last = Number(job.lastRun) || 0;
  const type = job.schedule?.type || 'minutes';
  if (type === 'daily') {
    const targetToday = dailyTarget(job, now);
    return now >= targetToday && last < targetToday;
  }
  const minutes = type === 'hourly' ? 60 : Math.max(1, Number(job.schedule?.minutes) || 30);
  return now - last >= minutes * 60000;
}

export function nextRun(job) {
  const last = Number(job.lastRun) || Date.now();
  const type = job.schedule?.type || 'minutes';
  if (type === 'daily') {
    const target = dailyTarget(job, Date.now());
    return target > Date.now() ? target : target + 86400000;
  }
  const minutes = type === 'hourly' ? 60 : Math.max(1, Number(job.schedule?.minutes) || 30);
  return last + minutes * 60000;
}

export async function runJob(job, { manual = false } = {}) {
  if (!job || RUNNING.has(job.id)) return null;
  RUNNING.add(job.id);
  window.dispatchEvent(new CustomEvent('cron-state', { detail: { id: job.id, running: true } }));
  try {
    const payload = await invoke('pi_run_once', {
      prompt: job.prompt,
      workspace: job.workspace || useStore.getState().rpiInfo?.workspace || undefined,
      model: job.model || undefined,
    });
    const { jobs } = await readJobs();
    const next = jobs.map((item) =>
      item.id === job.id
        ? {
            ...item,
            lastRun: Date.now(),
            lastStatus: payload?.ok ? 'ok' : 'error',
            lastOutput: String(payload?.stdout || payload?.stderr || '').slice(-4000),
          }
        : item,
    );
    await saveJobs(next);
    window.dispatchEvent(new CustomEvent('cron-run', { detail: { id: job.id, payload, manual } }));
    return payload;
  } catch (err) {
    const { jobs } = await readJobs();
    const next = jobs.map((item) =>
      item.id === job.id
        ? { ...item, lastRun: Date.now(), lastStatus: 'error', lastOutput: String(err?.message || err) }
        : item,
    );
    await saveJobs(next);
    window.dispatchEvent(new CustomEvent('cron-run', { detail: { id: job.id, error: err, manual } }));
    return null;
  } finally {
    RUNNING.delete(job.id);
    window.dispatchEvent(new CustomEvent('cron-state', { detail: { id: job.id, running: false } }));
  }
}

async function tick() {
  try {
    const { jobs } = await readJobs();
    for (const job of jobs) {
      if (isDue(job)) await runJob(job);
    }
  } catch {
    // settings may not exist yet
  }
}

export function startScheduler() {
  if (timer) return () => {};
  tick();
  timer = setInterval(tick, 30000);
  return () => {
    clearInterval(timer);
    timer = null;
  };
}
