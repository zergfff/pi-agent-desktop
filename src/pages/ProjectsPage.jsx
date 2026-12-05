import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { BookOpen, Check, Download, FolderGit2, FolderOpen, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useStore } from '../store';
import PageShell from './PageShell';

function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

export default function ProjectsPage({ onOpenProject, onImportSession }) {
  const projects = useStore((s) => s.projects);
  const workspace = useStore((s) => s.workspace || s.rpiInfo?.workspace || '');
  const upsertProject = useStore((s) => s.upsertProject);
  const removeProject = useStore((s) => s.removeProject);
  const renameProject = useStore((s) => s.renameProject);
  const [editingId, setEditingId] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [memoryProject, setMemoryProject] = useState(null);
  const [memoryText, setMemoryText] = useState('');
  const [memoryStatus, setMemoryStatus] = useState('');

  useEffect(() => {
    if (!workspace) return;
    if (!projects.some((p) => p.path.toLowerCase() === workspace.toLowerCase())) {
      upsertProject(workspace);
    }
  }, [workspace, projects, upsertProject]);

  const addProject = async () => {
    setBusy(true);
    setError('');
    try {
      const picked = await invoke('pick_folder');
      if (!picked) return;
      const project = upsertProject(picked);
      if (project) await onOpenProject(project.path);
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const open = async (project) => {
    setBusy(true);
    try {
      upsertProject(project.path, project.name);
      await onOpenProject(project.path);
    } finally {
      setBusy(false);
    }
  };

  const startRename = (project) => {
    setEditingId(project.id);
    setDraft(project.name);
  };
  const commitRename = () => {
    if (editingId) renameProject(editingId, draft);
    setEditingId('');
    setDraft('');
  };

  const openMemory = async (project) => {
    setMemoryProject(project);
    setMemoryStatus('读取中…');
    try {
      const text = await invoke('read_project_instructions', { path: project.path });
      setMemoryText(text || '');
      setMemoryStatus('');
    } catch (err) {
      setMemoryText('');
      setMemoryStatus(String(err?.message || err));
    }
  };

  const saveMemory = async () => {
    if (!memoryProject) return;
    setMemoryStatus('保存中…');
    try {
      await invoke('write_project_instructions', { path: memoryProject.path, content: memoryText });
      setMemoryStatus('已保存到 AGENTS.md');
    } catch (err) {
      setMemoryStatus(`保存失败：${err?.message || err}`);
    }
  };

  return (
    <PageShell
      title="项目"
      subtitle="把本地仓库作为长期工作区；打开项目会切换 pi 的工作目录并重启当前会话"
      actions={
        <>
          <button className="btn secondary" onClick={onImportSession}><Download size={13} /> 导入 Pi 会话</button>
          <button className="btn primary" onClick={addProject} disabled={busy}><Plus size={13} /> 添加项目</button>
        </>
      }
    >
      {error ? <div className="page-error">{error}</div> : null}
      <div className="project-grid">
        {projects.map((project) => (
          <div key={project.id} className={`project-card ${project.path === workspace ? 'active' : ''}`}>
            <div className="project-card-icon"><FolderGit2 size={17} /></div>
            <div className="project-card-main">
              {editingId === project.id ? (
                <div className="project-rename">
                  <input
                    autoFocus
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') commitRename();
                      if (event.key === 'Escape') setEditingId('');
                    }}
                  />
                  <button title="保存" onClick={commitRename}><Check size={12} /></button>
                  <button title="取消" onClick={() => setEditingId('')}><X size={12} /></button>
                </div>
              ) : (
                <div className="project-card-title">
                  {project.name}
                  {project.path === workspace ? <span className="pill ok">当前</span> : null}
                </div>
              )}
              <div className="project-card-path" title={project.path}>{project.path}</div>
              <div className="project-card-meta">上次打开 {fmtDate(project.lastOpened)}</div>
            </div>
            <div className="project-card-actions">
              <button title="项目说明（AGENTS.md）" onClick={() => openMemory(project)}><BookOpen size={13} /></button>
              <button title="重命名" onClick={() => startRename(project)}><Pencil size={13} /></button>
              <button title="删除项目" onClick={() => removeProject(project.id)}><Trash2 size={13} /></button>
              <button className="project-open" title="打开项目" onClick={() => open(project)} disabled={busy}><FolderOpen size={13} /> 打开</button>
            </div>
          </div>
        ))}
        {!projects.length ? (
          <div className="page-empty project-empty">
            <FolderGit2 size={22} />
            <span>还没有项目。添加一个本地仓库，pi 会以它为工作区启动。</span>
            <button className="btn secondary" onClick={addProject}>添加项目</button>
          </div>
        ) : null}
      </div>
      {memoryProject ? (
        <div className="modal-mask" onMouseDown={(event) => { if (event.target === event.currentTarget) setMemoryProject(null); }}>
          <div className="project-memory-modal">
            <div className="project-memory-head">
              <div>
                <strong>项目说明</strong>
                <span>{memoryProject.name} · AGENTS.md</span>
              </div>
              <button className="preview-btn" title="关闭" onClick={() => setMemoryProject(null)}><X size={14} /></button>
            </div>
            <p className="page-hint">保存后写入项目根目录的 AGENTS.md，pi 在下次启动/新会话时会作为项目上下文读取。</p>
            <textarea
              className="project-memory-editor"
              value={memoryText}
              onChange={(event) => setMemoryText(event.target.value)}
              placeholder="例如：本项目使用 pnpm；修改后运行 pnpm typecheck；不要改 generated/ 目录。"
              spellCheck={false}
            />
            <div className="project-memory-actions">
              <span>{memoryStatus}</span>
              <button className="btn secondary" onClick={() => setMemoryProject(null)}>关闭</button>
              <button className="btn primary" onClick={saveMemory} disabled={memoryStatus === '保存中…'}>保存</button>
            </div>
          </div>
        </div>
      ) : null}
    </PageShell>
  );
}
