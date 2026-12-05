import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { CalendarClock, Play, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import { nextRun, readJobs, runJob } from '../scheduler';
import PageShell from './PageShell';

const EMPTY = {
  name: '',
  prompt: '',
  schedule: { type: 'minutes', minutes: 30, time: '09:00' },
  workspace: '',
  model: '',
  enabled: true,
};

function scheduleLabel(job) {
  const s = job.schedule || {};
  if (s.type === 'daily') return `每天 ${s.time || '09:00'}`;
  if (s.type === 'hourly') return '每小时';
  return `每 ${s.minutes || 30} 分钟`;
}

function fmtTime(ms) {
  if (!ms) return '从未运行';
  return new Date(ms).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export default function CronPage() {
  const currentWorkspace = useStore((s) => s.rpiInfo?.workspace);
  const [jobs, setJobs] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [runningId, setRunningId] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const { jobs: list } = await readJobs();
      setJobs(list);
    } catch (err) {
      setStatus(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const onRun = () => load();
    const onState = (e) => setRunningId(e.detail?.running ? e.detail.id : '');
    window.addEventListener('cron-run', onRun);
    window.addEventListener('cron-state', onState);
    return () => {
      window.removeEventListener('cron-run', onRun);
      window.removeEventListener('cron-state', onState);
    };
  }, []);

  const save = async (list) => {
    const { settings } = await readJobs();
    await invoke('save_settings', { settings: { ...settings, cronJobs: list } });
    setJobs(list);
    window.dispatchEvent(new CustomEvent('cron-updated'));
  };

  const submit = async () => {
    if (!form.name.trim() || !form.prompt.trim()) {
      setStatus('名称和提示词不能为空');
      return;
    }
    const job = {
      ...form,
      id: editing || `cron_${Date.now().toString(36)}`,
      name: form.name.trim(),
      prompt: form.prompt.trim(),
      schedule: {
        type: form.schedule.type,
        minutes: Math.max(1, Number(form.schedule.minutes) || 30),
        time: form.schedule.time || '09:00',
      },
      workspace: form.workspace.trim() || currentWorkspace || '',
      lastRun: editing ? jobs.find((j) => j.id === editing)?.lastRun || 0 : Date.now(),
    };
    const next = editing ? jobs.map((j) => (j.id === editing ? job : j)) : [...jobs, job];
    await save(next);
    setForm(EMPTY);
    setEditing(null);
    setShowForm(false);
    setStatus('已保存');
  };

  const toggle = async (job) => {
    await save(jobs.map((j) => (j.id === job.id ? { ...j, enabled: !j.enabled } : j)));
  };

  const remove = async (id) => {
    await save(jobs.filter((j) => j.id !== id));
  };

  const runNow = async (job) => {
    setRunningId(job.id);
    setStatus(`正在运行「${job.name}」…`);
    const result = await runJob(job, { manual: true });
    setRunningId('');
    setStatus(result?.ok ? `「${job.name}」运行完成` : `「${job.name}」运行失败`);
    load();
  };

  const startEdit = (job) => {
    setEditing(job.id);
    setForm({ ...EMPTY, ...job, schedule: { ...EMPTY.schedule, ...job.schedule } });
    setShowForm(true);
    setStatus('');
  };

  return (
    <PageShell
      title="定时任务"
      subtitle="应用运行时按计划启动一次新的 pi 进程执行提示词；结果可在任务卡片查看。"
      actions={
        <>
          <button className="btn secondary" onClick={load} disabled={loading}><RefreshCw size={13} /> 刷新</button>
          <button className="btn primary" onClick={() => { setShowForm(true); setEditing(null); setForm(EMPTY); }}><Plus size={13} /> 新建任务</button>
        </>
      }
    >
      {status ? <div className="page-hint status-line">{status}</div> : null}

      {showForm ? (
        <div className="setting-card cron-form">
          <div className="setting-card-head">
            <div>
              <strong>{editing ? '编辑任务' : '新建任务'}</strong>
              <p>提示词会以 `pi -p` 无会话模式运行，工作区默认为当前项目。</p>
            </div>
            <CalendarClock size={16} />
          </div>
          <div className="form-grid">
            <div>
              <label className="field-label">名称</label>
              <input className="field-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：每日仓库巡检" />
            </div>
            <div>
              <label className="field-label">频率</label>
              <select className="field-input" value={form.schedule.type} onChange={(e) => setForm({ ...form, schedule: { ...form.schedule, type: e.target.value } })}>
                <option value="minutes">每隔 N 分钟</option>
                <option value="hourly">每小时</option>
                <option value="daily">每天定时</option>
              </select>
            </div>
            {form.schedule.type === 'minutes' ? (
              <div>
                <label className="field-label">间隔（分钟）</label>
                <input type="number" min="1" className="field-input" value={form.schedule.minutes} onChange={(e) => setForm({ ...form, schedule: { ...form.schedule, minutes: e.target.value } })} />
              </div>
            ) : null}
            {form.schedule.type === 'daily' ? (
              <div>
                <label className="field-label">时间</label>
                <input type="time" className="field-input" value={form.schedule.time} onChange={(e) => setForm({ ...form, schedule: { ...form.schedule, time: e.target.value } })} />
              </div>
            ) : null}
            <div>
              <label className="field-label">工作区（可选）</label>
              <input className="field-input mono" value={form.workspace} onChange={(e) => setForm({ ...form, workspace: e.target.value })} placeholder={currentWorkspace || '当前项目'} spellCheck={false} />
            </div>
          </div>
          <label className="field-label">提示词</label>
          <textarea className="field-input field-textarea" value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} placeholder="例如：检查 git 状态，列出未提交的改动，并给出下一步建议。" />
          <div className="form-actions">
            <button className="btn primary" onClick={submit}>{editing ? '保存' : '创建'}</button>
            <button className="btn secondary" onClick={() => { setShowForm(false); setEditing(null); setForm(EMPTY); }}>取消</button>
          </div>
        </div>
      ) : null}

      <div className="cron-list">
        {jobs.map((job) => (
          <div key={job.id} className={`setting-card cron-card ${job.enabled ? '' : 'muted'}`}>
            <div className="msg-card-head">
              <div>
                <strong>{job.name}</strong>
                <span className="pill">{scheduleLabel(job)}</span>
                {job.lastStatus ? <span className={`pill ${job.lastStatus === 'ok' ? 'ok' : 'err'}`}>{job.lastStatus === 'ok' ? '成功' : '失败'}</span> : null}
              </div>
              <label className="switch">
                <input type="checkbox" checked={!!job.enabled} onChange={() => toggle(job)} />
                <span />
              </label>
            </div>
            <p className="cron-prompt">{job.prompt}</p>
            <div className="cron-meta">
              <span>上次：{job.lastStatus ? fmtTime(job.lastRun) : '尚未运行'}</span>
              <span>下次：{job.enabled ? fmtTime(nextRun(job)) : '已停用'}</span>
              {job.workspace ? <code>{job.workspace}</code> : null}
            </div>
            <div className="msg-actions">
              <button className="btn secondary" onClick={() => runNow(job)} disabled={runningId === job.id}><Play size={12} /> {runningId === job.id ? '运行中…' : '立即运行'}</button>
              <button className="btn secondary" onClick={() => startEdit(job)}>编辑</button>
              <button className="btn danger" onClick={() => remove(job.id)}><Trash2 size={12} /> 删除</button>
            </div>
            {job.lastOutput ? (
              <details className="cron-output">
                <summary>上次输出</summary>
                <pre>{job.lastOutput}</pre>
              </details>
            ) : null}
          </div>
        ))}
        {!jobs.length && !loading ? <div className="page-empty">还没有定时任务。新建一个后，应用运行期间会按计划自动执行。</div> : null}
      </div>
    </PageShell>
  );
}
