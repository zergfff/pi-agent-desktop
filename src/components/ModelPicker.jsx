import { useMemo, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useStore } from '../store';
import { request } from '../rpc';

const PROVIDER_NAMES = {
  opendesign: 'OpenDesign',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  deepseek: 'DeepSeek',
  openrouter: 'OpenRouter',
  ollama: 'Ollama',
  'llama-cpp': 'llama.cpp',
};

function providerLabel(provider) {
  if (!provider) return 'Provider';
  return PROVIDER_NAMES[provider] || provider.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function modelLabel(value) {
  const raw = String(value || '');
  if (!raw || raw.includes('·')) return raw;
  const variant = raw.match(/\s+(Flash|Fast|Thinking|Preview|Latest)$/i)?.[1];
  return variant ? raw.replace(/\s+\S+$/, ` · ${variant}`) : raw;
}

export default function ModelPicker() {
  const models = useStore((s) => s.models);
  const model = useStore((s) => s.model);
  const setModel = useStore((s) => s.setModel);
  const addLog = useStore((s) => s.addLog);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const current = useMemo(
    () => models.find((m) => m.id === model?.id && (!model?.provider || m.provider === model.provider)),
    [models, model],
  );
  const rawLabel = modelLabel(current?.name || model?.name || model?.id || '选择模型');
  const shortLabel = rawLabel;
  const modelTitle = model?.provider && model?.id ? `${model.provider} / ${model.id}` : '切换模型';
  const grouped = useMemo(() => {
    const filtered = models.filter(
      (m) => !query || `${m.name} ${m.id} ${m.provider}`.toLowerCase().includes(query.toLowerCase()),
    );
    const map = new Map();
    for (const m of filtered) {
      const key = m.provider || 'provider';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(m);
    }
    return [...map.entries()];
  }, [models, query]);

  const choose = async (m) => {
    setOpen(false);
    try {
      await request('set_model', { modelId: m.id, provider: m.provider }, 15000);
      setModel({ provider: m.provider, id: m.id, name: m.name, contextWindow: m.contextWindow });
    } catch (err) {
      addLog({ stream: 'ui', line: `set_model: ${err.message}` });
    }
  };

  return (
    <div className="model-picker">
      <button className="composer-model" onClick={() => setOpen((v) => !v)} title={`${modelTitle} — 切换模型`}>
        <span>{shortLabel}</span>
        <ChevronDown size={13} />
      </button>
      {open ? (
        <>
          <div className="popover-mask" onClick={() => setOpen(false)} />
          <div className="model-popover">
            <div className="model-menu-head">
              <span>选择模型</span>
            </div>
            <div className="popover-search">
              <Search size={13} />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索模型…"
                spellCheck={false}
              />
            </div>
            <div className="model-scroll">
              {grouped.map(([provider, items]) => (
                <div key={provider} className="model-group">
                  <div className="model-group-label">{providerLabel(provider)}</div>
                  {items.map((m) => (
                    <button
                      key={`${m.provider}/${m.id}`}
                      className={`model-item ${m.id === model?.id && m.provider === model?.provider ? 'active' : ''}`}
                      onClick={() => choose(m)}
                    >
                      <div className="model-item-main">
                        <span>{modelLabel(m.name || m.id)}</span>
                        <small>{m.id}</small>
                      </div>
                      <div className="model-item-meta">
                        {m.contextWindow ? <span>{Math.round(m.contextWindow / 1000)}K</span> : null}
                        {m.id === model?.id && m.provider === model?.provider ? <Check size={13} /> : null}
                      </div>
                    </button>
                  ))}
                </div>
              ))}
              {!grouped.length ? <div className="model-empty">没有可用模型。检查 pi 的 models.json。</div> : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
