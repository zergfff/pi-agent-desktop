import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Camera, FileDiff, GitBranch, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { diffLines } from 'diff';
import { useStore } from '../store';
import PageShell from './PageShell';
import WorktreePanel from '../components/WorktreePanel';

function fmtTime(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const STATUS_LABEL = { added: '新增', modified: '修改', deleted: '删除', untracked: '未跟踪', renamed: '重命名', clean: '干净' };

export default function WorkPage() {
  const root = useStore((s) => s.rpiInfo?.workspace);
  const [tab, setTab] = useState('checkpoints');
  const [checkpoints, setCheckpoints] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [diff, setDiff] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [git, setGit] = useState(null);
  const [gitFile, setGitFile] = useState('');
  const [gitDiff, setGitDiff] = useState('');
  const [gitLoading, setGitLoading] = useState(false);

  const load = async () => {
    try {
      const list = await invoke('list_checkpoints');
      setCheckpoints(list);
      if (!selectedId && list[0]) setSelectedId(list[0].id);
    } catch (err) {
      setStatus(String(err?.message || err));
    }
  };

  const loadDiff = async (id) => {
    if (!id) return;
    setLoading(true);
    setStatus('');
    try {
      const result = await invoke('diff_checkpoint', { id });
      setDiff(result);
      setSelectedFile(result.files?.[0] || null);
    } catch (err) {
      setStatus(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  };

  const loadGit = async () => {
    if (!root) return;
    setGitLoading(true);
    setStatus('');
    try {
      const result = await invoke('git_status', { path: root });
      setGit(result);
      if (result.isRepo && result.files?.length) {
        await loadGitDiff(result.files[0].path);
      } else {
        setGitFile('');
        setGitDiff('');
      }
    } catch (err) {
      setStatus(`Git 读取失败：${err?.message || err}`);
      setGit(null);
    } finally {
      setGitLoading(false);
    }
  };

  const loadGitDiff = async (path) => {
    setGitFile(path);
    try {
      const result = await invoke('git_diff', { path: root, file: path });
      setGitDiff(result.diff || '');
    } catch (err) {
      setGitDiff(String(err?.message || err));
    }
  };

  useEffect(() => { load(); }, []);
  useEffect(() => { if (selectedId) loadDiff(selectedId); }, [selectedId]);
  useEffect(() => { if (tab === 'git') loadGit(); }, [tab, root]);

  const create = async () => {
    if (!root) return;
    setLoading(true);
    try {
      const cp = await invoke('snapshot_workspace', { root, label: `检查点 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}` });
      await load();
      setSelectedId(cp.id);
      setStatus('检查点已创建');
    } catch (err) {
      setStatus(`创建失败：${err?.message || err}`);
    } finally {
      setLoading(false);
    }
  };

  const restore = async () => {
    if (!selectedId) return;
    // eslint-disable-next-line no-alert
    if (!window.confirm('恢复检查点会覆盖当前工作区中对应文件，继续？')) return;
    try {
      const result = await invoke('restore_checkpoint', { id: selectedId });
      setStatus(`已恢复 ${result.restored} 个文件`);
      await loadDiff(selectedId);
    } catch (err) {
      setStatus(`恢复失败：${err?.message || err}`);
    }
  };

  const remove = async (id) => {
    // eslint-disable-next-line no-alert
    if (!window.confirm('删除这个检查点？')) return;
    await invoke('delete_checkpoint', { id });
    if (selectedId === id) {
      setSelectedId('');
      setDiff(null);
      setSelectedFile(null);
    }
    await load();
  };

  const selectedMeta = checkpoints.find((cp) => cp.id === selectedId);
  const diffParts = useMemo(() => {
    if (!selectedFile) return [];
    const oldText = selectedFile.old || '';
    const newText = selectedFile.new || '';
    if (selectedFile.binary) return [];
    return diffLines(oldText, newText);
  }, [selectedFile]);

  const gitLines = useMemo(() => (gitDiff || '').split('\n'), [gitDiff]);
  const changedCount = git?.files?.length || 0;

  return (
    <PageShell
      title="工作区"
      subtitle={root ? `审阅修改、检查点和 Git 差异：${root}` : '打开工作区后可创建检查点'}
      tabs={[
        { id: 'checkpoints', label: '检查点', count: checkpoints.length },
        { id: 'git', label: 'Git 审阅', count: changedCount },
        { id: 'worktrees', label: '工作树' },
      ]}
      tab={tab}
      onTab={setTab}
      actions={tab === 'checkpoints' ? (
        <>
          <button className="btn secondary" onClick={() => selectedId && loadDiff(selectedId)} disabled={!selectedId || loading}><FileDiff size={13} /> 刷新差异</button>
          <button className="btn primary" onClick={create} disabled={!root || loading}><Plus size={13} /> 创建检查点</button>
        </>
      ) : tab === 'git' ? (
        <button className="btn secondary" onClick={loadGit} disabled={!root || gitLoading}><RefreshCw size={13} className={gitLoading ? 'spin' : ''} /> 刷新 Git</button>
      ) : null}
    >
      {status ? <div className="page-hint status-line">{status}</div> : null}
      {tab === 'checkpoints' ? (
        <div className="work-layout">
          <div className="checkpoint-list">
            <div className="page-section-head"><Camera size={14} /> 检查点 {checkpoints.length}</div>
            {checkpoints.map((cp) => (
              <div key={cp.id} className={`checkpoint-row ${selectedId === cp.id ? 'active' : ''}`} onClick={() => setSelectedId(cp.id)}>
                <div className="checkpoint-main">
                  <span>{cp.label || '检查点'}</span>
                  <small>{fmtTime(cp.created)} · {cp.files?.length || 0} 个文件</small>
                </div>
                <button className="checkpoint-del" title="删除检查点" onClick={(e) => { e.stopPropagation(); remove(cp.id); }}><Trash2 size={12} /></button>
              </div>
            ))}
            {!checkpoints.length ? <div className="page-empty">还没有检查点。先创建一个基线，再修改文件查看差异。</div> : null}
          </div>

          <div className="work-review">
            <div className="work-review-head">
              <div>
                <strong>{selectedMeta?.label || '选择检查点'}</strong>
                {diff ? <span>{diff.files?.length || 0} 个文件有变化</span> : null}
              </div>
              <button className="btn danger" onClick={restore} disabled={!diff}><RotateCcw size={12} /> 恢复检查点</button>
            </div>
            <div className="work-files">
              {diff?.files?.map((file) => (
                <button key={file.path} className={`work-file-row ${selectedFile?.path === file.path ? 'active' : ''}`} onClick={() => setSelectedFile(file)}>
                  <span className={`work-status ${file.status}`}>{STATUS_LABEL[file.status] || file.status}</span>
                  <span className="work-file-path">{file.path}</span>
                </button>
              ))}
              {diff && !diff.files?.length ? <div className="page-empty">工作区与检查点一致。</div> : null}
            </div>
            <div className="work-diff">
              {selectedFile ? (
                selectedFile.binary ? (
                  <div className="page-empty">二进制文件已变化，无法显示文本差异。</div>
                ) : (
                  <pre className="diff-pre">
                    {diffParts.map((part, index) => (
                      <span key={index} className={part.added ? 'diff-add' : part.removed ? 'diff-del' : ''}>
                        {part.value}
                      </span>
                    ))}
                  </pre>
                )
              ) : (
                <div className="page-empty">选择左侧文件查看差异。</div>
              )}
            </div>
          </div>
        </div>
      ) : tab === 'git' ? (
        <div className="work-layout">
          <div className="checkpoint-list">
            <div className="page-section-head"><GitBranch size={14} /> {git?.branch ? `分支 ${git.branch}` : 'Git 变更'} {changedCount ? `· ${changedCount}` : ''}</div>
            {git?.files?.map((file) => (
              <div key={file.path} className={`checkpoint-row git-file-row ${gitFile === file.path ? 'active' : ''}`} onClick={() => loadGitDiff(file.path)}>
                <div className="checkpoint-main">
                  <span className="work-file-path">{file.path}</span>
                  <small>{STATUS_LABEL[file.status] || file.status}</small>
                </div>
              </div>
            ))}
            {git && !git.isRepo ? <div className="page-empty">当前工作区不是 Git 仓库。{git.error ? <span className="git-error-detail">{git.error}</span> : null}</div> : null}
            {git?.isRepo && !changedCount ? <div className="page-empty">工作树干净，没有待审阅的修改。</div> : null}
            {!git && gitLoading ? <div className="page-empty">读取 Git 状态…</div> : null}
          </div>
          <div className="work-review">
            <div className="work-review-head">
              <div>
                <strong>{gitFile || '选择文件'}</strong>
                <span>{gitFile ? root : '选择左侧文件查看 diff'}</span>
              </div>
            </div>
            <div className="work-diff">
              {gitFile ? (
                <pre className="diff-pre git-diff">
                  {gitLines.map((line, index) => (
                    <span
                      key={index}
                      className={
                        line.startsWith('@@') ? 'git-line git-hunk'
                          : line.startsWith('+++') || line.startsWith('---') ? 'git-line git-meta'
                            : line.startsWith('+') ? 'git-line git-add'
                              : line.startsWith('-') ? 'git-line git-del' : 'git-line'
                      }
                    >
                      {line || ' '}
                    </span>
                  ))}
                </pre>
              ) : (
                <div className="page-empty">选择左侧文件查看 Git diff。</div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <WorktreePanel root={root} />
      )}
    </PageShell>
  );
}
