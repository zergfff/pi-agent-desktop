import { useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Check, KeyRound, Loader2, Pencil, Plus, RefreshCw, Save, Server, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import { PROVIDER_PRESETS, lookupModelMeta, providerPreset } from '../providerCatalog';

const API_MODES = [
  { id: 'auto', label: '自动识别' },
  { id: 'openai-completions', label: 'Chat Completions' },
  { id: 'anthropic-messages', label: 'Anthropic Messages' },
  { id: 'google-generative-ai', label: 'Google Gemini' },
  { id: 'openai-responses', label: 'Responses API' },
];

function emptyForm(presetId = 'custom') {
  const preset = providerPreset(presetId) || providerPreset('custom');
  return {
    presetId: preset.id,
    providerId: preset.id === 'custom' ? '' : preset.id,
    name: preset.id === 'custom' ? '' : preset.name,
    baseUrl: preset.baseUrl,
    api: preset.api || 'auto',
    apiKey: '',
  };
}

function enrich(model, preferCatalog = false) {
  const meta = lookupModelMeta(model.id || model.name);
  const known = preferCatalog && meta.exact;
  const input = known ? meta.input : (Array.isArray(model.input) && model.input.length ? model.input : meta.input);
  const id = model.id || model.name;
  const apiName = model.name && model.name !== id ? model.name : '';
  return {
    ...meta,
    ...model,
    id,
    name: apiName || meta.name || id,
    contextWindow: Number((known ? meta.contextWindow : (model.contextWindow || meta.contextWindow)) || meta.contextWindow || 128000),
    maxTokens: Number((known ? meta.maxTokens : (model.maxTokens || meta.maxTokens)) || meta.maxTokens || 16384),
    reasoning: known ? meta.reasoning : (model.reasoning ?? meta.reasoning),
    input: input.includes('image') ? ['text', 'image'] : ['text'],
    source: known ? 'Pi 模型目录' : (model.contextWindow ? 'API / 目录' : (meta.source === 'pi-catalog' ? 'Pi 模型目录' : '默认值')),
  };
}

function serializeModel(model) {
  return {
    id: model.id,
    name: model.name || model.id,
    contextWindow: Math.max(1, Number(model.contextWindow) || 128000),
    maxTokens: Math.max(1, Number(model.maxTokens) || 16384),
    reasoning: Boolean(model.reasoning),
    input: model.input?.includes('image') ? ['text', 'image'] : ['text'],
    ...(model.thinkingLevelMap ? { thinkingLevelMap: model.thinkingLevelMap } : {}),
  };
}

function parseConfig(text) {
  const parsed = JSON.parse(text || '{"providers":{}}');
  if (!parsed.providers || typeof parsed.providers !== 'object' || Array.isArray(parsed.providers)) {
    throw new Error('models.json 需要 providers 对象');
  }
  return parsed;
}

export default function ProviderEditor({ configText, onChangeText, onRestart }) {
  const providers = useMemo(() => {
    try {
      return parseConfig(configText).providers;
    } catch {
      return {};
    }
  }, [configText]);
  const currentModel = useStore((s) => s.model);
  const [form, setForm] = useState(() => emptyForm('custom'));
  const [editingId, setEditingId] = useState(null);
  const [selectedModels, setSelectedModels] = useState([]);
  const [fetchedModels, setFetchedModels] = useState([]);
  const [modelQuery, setModelQuery] = useState('');
  const [manualModel, setManualModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const providerEntries = Object.entries(providers);
  const filteredFetched = fetchedModels.filter((model) => {
    const q = modelQuery.trim().toLowerCase();
    return !q || `${model.id} ${model.name}`.toLowerCase().includes(q);
  });
  const selectedIds = new Set(selectedModels.map((model) => model.id));

  const resetForm = (presetId = 'custom') => {
    setEditingId(null);
    setForm(emptyForm(presetId));
    setSelectedModels([]);
    setFetchedModels([]);
    setModelQuery('');
    setManualModel('');
    setMessage('');
  };

  const loadProvider = (id) => {
    const config = providers[id];
    if (!config) return;
    const preset = providerPreset(id) || providerPreset('custom');
    setEditingId(id);
    setForm({
      presetId: preset.id,
      providerId: id,
      name: config.name || id || preset.name,
      baseUrl: config.baseUrl || preset.baseUrl || '',
      api: config.api || preset.api || 'auto',
      apiKey: '',
    });
    setSelectedModels((config.models || []).map(enrich));
    setFetchedModels([]);
    setModelQuery('');
    setManualModel('');
    setMessage(config.apiKey ? '已载入 Provider；API Key 留空会保留原密钥。' : '已载入 Provider。');
  };

  const applyPreset = (presetId) => {
    const preset = providerPreset(presetId);
    if (!preset) return;
    if (providers[presetId] && presetId !== 'custom') {
      loadProvider(presetId);
      return;
    }
    setEditingId(null);
    setForm({
      presetId,
      providerId: preset.id === 'custom' ? '' : preset.id,
      name: preset.id === 'custom' ? '' : preset.name,
      baseUrl: preset.baseUrl,
      api: preset.api || 'auto',
      apiKey: '',
    });
    setSelectedModels([]);
    setFetchedModels([]);
    setModelQuery('');
    setManualModel('');
    setMessage('');
  };

  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const addFetched = (model) => {
    if (selectedIds.has(model.id)) {
      setSelectedModels((prev) => prev.filter((item) => item.id !== model.id));
    } else {
      setSelectedModels((prev) => [...prev, enrich(model, true)]);
    }
  };

  const addManualModel = () => {
    const id = manualModel.trim();
    if (!id) return;
    const existing = fetchedModels.find((model) => model.id === id);
    if (existing) addFetched(existing);
    else if (!selectedIds.has(id)) setSelectedModels((prev) => [...prev, enrich({ id, name: id }, true)]);
    setManualModel('');
  };

  const patchSelected = (id, patch) => {
    setSelectedModels((prev) => prev.map((model) => (model.id === id ? { ...model, ...patch } : model)));
  };

  const keyForRequest = () => {
    if (form.apiKey.trim()) return form.apiKey.trim();
    if (editingId) return String(providers[editingId]?.apiKey || '');
    return '';
  };

  const fetchModels = async () => {
    if (!form.baseUrl.trim()) {
      setMessage('先填写 API 地址。');
      return;
    }
    setBusy(true);
    setMessage('正在检测 API 并读取模型列表…');
    try {
      const result = await invoke('list_provider_models', {
        baseUrl: form.baseUrl.trim(),
        apiKey: keyForRequest(),
        api: form.api || 'auto',
      });
      const models = (result.models || []).map((model) => enrich(model, true));
      setFetchedModels(models);
      setMessage(`连接成功 · ${models.length} 个模型 · API：${result.api}`);
      setForm((prev) => ({ ...prev, api: prev.api === 'auto' ? result.api : prev.api }));
      if (!selectedModels.length && models[0]) {
        setSelectedModels([models[0]]);
      }
    } catch (err) {
      setMessage(`连接失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const saveProvider = async (restart = false) => {
    const providerId = form.providerId.trim();
    if (!providerId) {
      setMessage('Provider ID 不能为空。');
      return;
    }
    if (!form.baseUrl.trim()) {
      setMessage('API 地址不能为空。');
      return;
    }
    if (!selectedModels.length) {
      setMessage('至少选择一个模型。');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const config = parseConfig(configText);
      const old = config.providers[providerId] || {};
      const entry = {
        ...old,
        name: form.name.trim() || providerPreset(form.presetId)?.name || providerId,
        baseUrl: form.baseUrl.trim(),
        api: form.api === 'auto' ? 'openai-completions' : form.api,
        models: selectedModels.map(serializeModel),
      };
      if (form.apiKey.trim()) entry.apiKey = form.apiKey.trim();
      else if (!old.apiKey) delete entry.apiKey;
      config.providers[providerId] = entry;
      const nextText = JSON.stringify(config, null, 2);
      await invoke('save_models_config', { text: nextText });
      onChangeText(nextText);
      setEditingId(providerId);
      setMessage(restart ? '已保存，正在重启 pi…' : '已保存；重启 pi 后会出现在模型选择器中。');
      if (restart) onRestart();
    } catch (err) {
      setMessage(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const deleteProvider = async (id) => {
    if (!window.confirm(`删除 Provider「${id}」？`)) return;
    try {
      const config = parseConfig(configText);
      delete config.providers[id];
      const nextText = JSON.stringify(config, null, 2);
      await invoke('save_models_config', { text: nextText });
      onChangeText(nextText);
      if (editingId === id) resetForm();
      setMessage('已删除。重启 pi 后生效。');
    } catch (err) {
      setMessage(String(err?.message || err));
    }
  };

  return (
    <div className="provider-editor">
      <div className="provider-list">
        {providerEntries.length ? providerEntries.map(([id, config]) => {
          const preset = providerPreset(id);
          const models = Array.isArray(config.models) ? config.models : [];
          const active = currentModel?.provider === id;
          return (
            <div className={`provider-row ${editingId === id ? 'editing' : ''}`} key={id}>
              <button className="provider-main" onClick={() => loadProvider(id)}>
                <span className="provider-row-title">
                  <strong>{config.name || preset?.name || id}</strong>
                  {active ? <span className="provider-badge"><Check size={10} /> 当前</span> : null}
                  <code>{id}</code>
                </span>
                <span className="provider-row-url">{config.baseUrl || '未设置 API 地址'}</span>
                <span className="provider-row-meta">
                  {models.length} 个模型
                  {config.apiKey ? ' · 已保存 Key' : ' · 未设置 Key'}
                </span>
              </button>
              <div className="provider-row-actions">
                <button className="icon-action" title="编辑" onClick={() => loadProvider(id)}><Pencil size={12} /></button>
                <button className="icon-action danger" title="删除" onClick={() => deleteProvider(id)}><Trash2 size={12} /></button>
              </div>
            </div>
          );
        }) : (
          <div className="provider-empty">还没有 Provider。选一个供应商模板，填入 API 地址和 Key 即可。</div>
        )}
      </div>

      <div className="provider-form">
        <div className="provider-form-head">
          <span><Server size={13} /> {editingId ? `编辑 ${editingId}` : '添加 Provider'}</span>
          <button className="provider-new" onClick={() => resetForm('custom')}><Plus size={12} /> 新建</button>
        </div>
        <label className="provider-field">
          <span>供应商模板</span>
          <select value={form.presetId} onChange={(e) => applyPreset(e.target.value)}>
            {PROVIDER_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.name}</option>
            ))}
          </select>
        </label>
        <div className="provider-grid">
          <label className="provider-field">
            <span>显示名称</span>
            <input value={form.name} onChange={(e) => setField('name', e.target.value)} placeholder="例如 OpenAI" />
          </label>
          <label className="provider-field">
            <span>Provider ID</span>
            <input
              value={form.providerId}
              onChange={(e) => setField('providerId', e.target.value.replace(/\s+/g, '-').toLowerCase())}
              readOnly={Boolean(editingId) || form.presetId !== 'custom'}
              placeholder="my-provider"
            />
          </label>
        </div>
        <label className="provider-field">
          <span>API 地址</span>
          <input value={form.baseUrl} onChange={(e) => setField('baseUrl', e.target.value)} placeholder="https://api.openai.com/v1" spellCheck={false} />
        </label>
        <div className="provider-grid">
          <label className="provider-field">
            <span>API 类型</span>
            <select value={form.api} onChange={(e) => setField('api', e.target.value)}>
              {API_MODES.map((mode) => <option key={mode.id} value={mode.id}>{mode.label}</option>)}
            </select>
          </label>
          <label className="provider-field">
            <span>API Key</span>
            <input
              type="password"
              value={form.apiKey}
              onChange={(e) => setField('apiKey', e.target.value)}
              placeholder={editingId && providers[editingId]?.apiKey ? '已保存，留空保持不变' : '粘贴 API Key'}
              spellCheck={false}
            />
          </label>
        </div>
        <div className="provider-actions">
          <button className="btn secondary" onClick={fetchModels} disabled={busy}>
            {busy ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} 检测并获取模型
          </button>
          <span className="provider-status">{message}</span>
        </div>

        {fetchedModels.length ? (
          <div className="provider-model-picker">
            <div className="provider-subhead">
              <span>Provider 返回的模型</span>
              <input value={modelQuery} onChange={(e) => setModelQuery(e.target.value)} placeholder="搜索模型…" />
            </div>
            <div className="provider-model-list">
              {filteredFetched.map((model) => (
                <button
                  key={model.id}
                  className={`provider-model-option ${selectedIds.has(model.id) ? 'selected' : ''}`}
                  onClick={() => addFetched(model)}
                >
                  <span className="provider-check">{selectedIds.has(model.id) ? <Check size={11} /> : null}</span>
                  <span className="provider-model-main">
                    <strong>{model.name || model.id}</strong>
                    <code>{model.id}</code>
                  </span>
                  <span className="provider-model-meta">
                    {model.contextWindow ? `${Math.round(model.contextWindow / 1000)}K 上下文` : '上下文未知'}
                    {model.reasoning ? ' · 推理' : ''}
                    {model.input?.includes('image') ? ' · 视觉' : ''}
                  </span>
                </button>
              ))}
              {!filteredFetched.length ? <div className="provider-empty">没有匹配的模型。</div> : null}
            </div>
          </div>
        ) : null}

        <div className="provider-manual">
          <input value={manualModel} onChange={(e) => setManualModel(e.target.value)} placeholder="也可以手动输入模型 ID，例如 gpt-4.1" spellCheck={false} />
          <button className="btn ghost" onClick={addManualModel} disabled={!manualModel.trim()}>添加模型</button>
        </div>

        {selectedModels.length ? (
          <div className="provider-selected">
            <div className="provider-subhead"><span>已选模型 · 参数会自动填入，也可以修改</span></div>
            <div className="provider-selected-scroll">
              <table>
                <thead>
                  <tr><th>模型 ID</th><th>上下文</th><th>最大输出</th><th>推理</th><th>视觉</th><th /></tr>
                </thead>
                <tbody>
                  {selectedModels.map((model) => (
                    <tr key={model.id}>
                      <td><code>{model.id}</code><small>{model.source}</small></td>
                      <td><input type="number" value={model.contextWindow} onChange={(e) => patchSelected(model.id, { contextWindow: Number(e.target.value) })} /></td>
                      <td><input type="number" value={model.maxTokens} onChange={(e) => patchSelected(model.id, { maxTokens: Number(e.target.value) })} /></td>
                      <td><input type="checkbox" checked={Boolean(model.reasoning)} onChange={(e) => patchSelected(model.id, { reasoning: e.target.checked })} /></td>
                      <td><input type="checkbox" checked={model.input?.includes('image')} onChange={(e) => patchSelected(model.id, { input: e.target.checked ? ['text', 'image'] : ['text'] })} /></td>
                      <td><button className="icon-action danger" title="移除" onClick={() => setSelectedModels((prev) => prev.filter((item) => item.id !== model.id))}><Trash2 size={11} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        <div className="provider-actions provider-save-row">
          <button className="btn primary" onClick={() => saveProvider(false)} disabled={busy}>
            {busy ? <Loader2 size={13} className="spin" /> : <Save size={13} />} 保存 Provider
          </button>
          <button className="btn secondary" onClick={() => saveProvider(true)} disabled={busy}>
            <RefreshCw size={13} /> 保存并重启 pi
          </button>
          {editingId ? <button className="btn ghost" onClick={() => deleteProvider(editingId)} disabled={busy}><Trash2 size={13} /> 删除</button> : null}
        </div>
        <div className="settings-hint">
          <KeyRound size={11} /> 密钥只写入本机 <code>~/.pi/agent/models.json</code>。常见模型的上下文、最大输出、推理和视觉能力在选中后自动填充；Provider 自己的 <code>/models</code> 返回优先。
        </div>
      </div>
    </div>
  );
}
