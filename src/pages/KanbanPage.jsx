import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ArrowRight, Columns3, GripVertical, Plus, Send, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import PageShell from './PageShell';

const COLUMNS = [
  { id: 'backlog', label: '待办' },
  { id: 'doing', label: '进行中' },
  { id: 'review', label: '待审核' },
  { id: 'done', label: '完成' },
];

const EMPTY = { title: '', desc: '', assignee: '', priority: 'normal' };

function uid() {
  return `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export default function KanbanPage() {
  const [tasks, setTasks] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(null);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [dragging, setDragging] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const settings = await invoke('read_settings');
      setTasks(Array.isArray(settings?.kanban?.tasks) ? settings.kanban.tasks : []);
    } catch (err) {
      setStatus(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const persist = async (next) => {
    const settings = await invoke('read_settings');
    await invoke('save_settings', { settings: { ...settings, kanban: { tasks: next } } });
    setTasks(next);
  };

  const addTask = async () => {
    if (!form.title.trim()) {
      setStatus('任务标题不能为空');
      return;
    }
    const task = {
      id: editing || uid(),
      title: form.title.trim(),
      desc: form.desc.trim(),
      assignee: form.assignee.trim(),
      priority: form.priority,
      status: editing ? tasks.find((item) => item.id === editing)?.status || 'backlog' : 'backlog',
      createdAt: editing ? tasks.find((item) => item.id === editing)?.createdAt || Date.now() : Date.now(),
      updatedAt: Date.now(),
    };
    const next = editing ? tasks.map((item) => (item.id === editing ? task : item)) : [...tasks, task];
    await persist(next);
    setForm(EMPTY);
    setEditing(null);
    setStatus('已保存');
  };

  const move = async (id, status) => {
    if (!status) return;
    await persist(tasks.map((task) => (task.id === id ? { ...task, status, updatedAt: Date.now() } : task)));
  };

  const remove = async (id) => {
    if (!window.confirm('删除这个任务？')) return;
    await persist(tasks.filter((task) => task.id !== id));
  };

  const edit = (task) => {
    setEditing(task.id);
    setForm({ title: task.title, desc: task.desc || '', assignee: task.assignee || '', priority: task.priority || 'normal' });
    setStatus('');
  };

  const dispatch = (task) => {
    const st = useStore.getState();
    st.createSession();
    st.setDraft(`看板任务：${task.title}\n\n${task.desc || ''}${task.assignee ? `\n\n建议委派给子代理：${task.assignee}` : ''}`);
    st.setView('chat');
  };

  return (
    <PageShell
      title="看板"
      subtitle="本地多 Agent 任务看板：把任务拖到不同阶段，派发时创建新会话并交给子代理。"
      actions={<button className="btn secondary" onClick={load} disabled={loading}>刷新</button>}
    >
      {status ? <div className="page-hint status-line">{status}</div> : null}
      <div className="kanban-add">
        <input className="field-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="任务标题" />
        <input className="field-input" value={form.assignee} onChange={(e) => setForm({ ...form, assignee: e.target.value })} placeholder="指派子代理（可选）" />
        <select className="field-input" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
          <option value="low">低优先级</option>
          <option value="normal">普通</option>
          <option value="high">高优先级</option>
        </select>
        <button className="btn primary" onClick={addTask}><Plus size={13} /> {editing ? '保存任务' : '添加任务'}</button>
        {editing ? <button className="btn secondary" onClick={() => { setEditing(null); setForm(EMPTY); }}>取消</button> : null}
      </div>
      <textarea className="field-input field-textarea kanban-desc" value={form.desc} onChange={(e) => setForm({ ...form, desc: e.target.value })} placeholder="任务描述、验收标准或上下文（可选）" />

      <div className="kanban-board">
        {COLUMNS.map((column) => {
          const items = tasks.filter((task) => task.status === column.id);
          return (
            <div
              key={column.id}
              className={`kanban-column ${dragging ? 'drop-ready' : ''}`}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => { move(dragging, column.id); setDragging(''); }}
            >
              <div className="kanban-col-head"><span><Columns3 size={12} /> {column.label}</span><small>{items.length}</small></div>
              <div className="kanban-stack">
                {items.map((task) => (
                  <div
                    key={task.id}
                    className={`kanban-card priority-${task.priority || 'normal'}`}
                    draggable
                    onDragStart={() => setDragging(task.id)}
                    onDragEnd={() => setDragging('')}
                  >
                    <div className="kanban-card-head">
                      <GripVertical size={12} />
                      <strong>{task.title}</strong>
                    </div>
                    {task.desc ? <p>{task.desc}</p> : null}
                    <div className="kanban-card-meta">
                      {task.assignee ? <span className="pill">{task.assignee}</span> : null}
                      <span className={`pill ${task.priority === 'high' ? 'err' : ''}`}>{task.priority === 'high' ? '高' : task.priority === 'low' ? '低' : '普通'}</span>
                    </div>
                    <div className="kanban-card-actions">
                      <button className="btn secondary" onClick={() => dispatch(task)}><Send size={11} /> 派发</button>
                      <button className="btn ghost" onClick={() => edit(task)}>编辑</button>
                      {column.id !== 'done' ? (
                        <button className="btn ghost" onClick={() => move(task.id, COLUMNS[Math.min(COLUMNS.length - 1, COLUMNS.findIndex((c) => c.id === column.id) + 1)].id)}>
                          下一阶段 <ArrowRight size={11} />
                        </button>
                      ) : null}
                      <button className="btn danger" onClick={() => remove(task.id)}><Trash2 size={11} /></button>
                    </div>
                  </div>
                ))}
                {!items.length ? <div className="kanban-empty">拖到这里</div> : null}
              </div>
            </div>
          );
        })}
      </div>
    </PageShell>
  );
}
