import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { FolderOpen, GitBranch, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useStore } from '../store';

export default function WorktreePanel({ root }) {
  const setWorkspace = useStore((s) => s.setWorkspace);
  const [worktrees, setWorktrees] = useState([]);
  const [branches, setBranches] = useState([]);
  const [form, setForm] = useState({ target: '', branch: '', create: false });
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    if (!root) return;
    setLoading(true);
    setStatus('');
    try {
      const result = await invoke('git_worktrees', { path: root });
      setWorktrees(result.worktrees || []);
      const branchResult = await invoke('git_branches', { path: root });
      setBranches(branchResult.branches || []);
      if (!form.branch && branchResult.branches?.[0]) {
        setForm((prev) => ({ ...prev, branch: branchResult.branches[0] }));
      }
    } catch (err) {
      setStatus(`读取工作树失败：${err?.message || err}`);
      setWorktrees([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [root]);

  const add = async () => {
    if (!root || !form.target.trim() || !form.branch.trim()) {
      setStatus('工作树目录和分支不能为空');
      return;
    }
    setBusy(true);
    try {
      await invoke('git_worktree_add', {
        path: root,
        target: form.target.trim(),
        branch: form.branch.trim(),
        createBranch: form.create,
      });
      setStatus('工作树已创建');
      setForm({ target: '', branch: '', create: false });
      await load();
    } catch (err) {
      setStatus(`创建失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (target) => {
    if (!window.confirm(`删除工作树 ${target}？`)) return;
    setBusy(true);
    try {
      await invoke('git_worktree_remove', { path: root, target, force: false });
      setStatus('工作树已删除');
      await load();
    } catch (err) {
      setStatus(`删除失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const open = async (target) => {
    await invoke('open_path', { path: target }).catch(() => {});
  };

  return (
    <div className="worktree-panel">
      {status ? <div className="page-hint status-line">{status}</div> : null}
      <div className="worktree-form">
        <div className="page-section-head"><GitBranch size={14} /> 新建工作树</div>
        <div className="worktree-grid">
          <label className="field-label">目录<input className="field-input mono" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} placeholder={root ? `${root}-wt-feature` : 'D:\\projects\\my-wt'} spellCheck={false} /></label>
          <label className="field-label">分支
            <input className="field-input mono" list="worktree-branches" value={form.branch} onChange={(e) => setForm({ ...form, branch: e.target.value })} placeholder="feature/my-branch" spellCheck={false} />
            <datalist id="worktree-branches">{branches.map((branch) => <option key={branch} value={branch} />)}</datalist>
          </label>
          <label className="worktree-check"><input type="checkbox" checked={form.create} onChange={(e) => setForm({ ...form, create: e.target.checked })} /> 创建新分支</label>
          <button className="btn primary" onClick={add} disabled={busy || !root}><Plus size={13} /> 创建工作树</button>
          <button className="btn secondary" onClick={load} disabled={busy || loading}><RefreshCw size={13} className={loading ? 'spin' : ''} /> 刷新</button>
        </div>
      </div>
      <div className="worktree-list">
        {worktrees.map((worktree) => {
          const isMain = worktree.path === root;
          return (
            <div key={worktree.path} className="worktree-row">
              <div className="worktree-main">
                <div className="worktree-title">
                  <GitBranch size={13} />
                  <strong>{worktree.branch || (worktree.detached ? 'detached HEAD' : '（未命名）')}</strong>
                  {isMain ? <span className="pill">主工作区</span> : null}
                </div>
                <code>{worktree.path}</code>
                {worktree.head ? <small>{worktree.head.slice(0, 12)}</small> : null}
              </div>
              <div className="worktree-actions">
                <button className="btn secondary" onClick={() => open(worktree.path)}><FolderOpen size={12} /> 打开文件夹</button>
                {!isMain ? (
                  <>
                    <button className="btn ghost" onClick={() => { setWorkspace(worktree.path); window.dispatchEvent(new CustomEvent('workspace-changed')); }}>切换工作区</button>
                    <button className="btn danger" onClick={() => remove(worktree.path)} disabled={busy}><Trash2 size={12} /> 删除</button>
                  </>
                ) : null}
              </div>
            </div>
          );
        })}
        {!worktrees.length && !loading ? <div className="page-empty">当前目录不是 Git 仓库，或还没有工作树。</div> : null}
      </div>
    </div>
  );
}
