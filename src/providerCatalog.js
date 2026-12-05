// Built-in provider presets and common chat-model metadata.
//
// Provider endpoints follow each vendor's documented OpenAI/Anthropic/Google
// compatible API. Model defaults are a curated snapshot of the public Pi model
// catalog (github.com/earendil-works/pi, packages/ai/src/providers/data) —
// context/output limits, reasoning and image support. They are only defaults:
// every field stays editable in Settings, and /models metadata returned by the
// provider wins when it is present.

export const PROVIDER_PRESETS = [
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', api: 'openai-completions', keyHint: 'sk-…' },
  { id: 'anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com', api: 'anthropic-messages', keyHint: 'sk-ant-…' },
  { id: 'google', name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', api: 'google-generative-ai', keyHint: 'AIza…' },
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', api: 'openai-completions', keyHint: 'sk-…' },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', api: 'openai-completions', keyHint: 'sk-or-…' },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', api: 'openai-completions', keyHint: 'gsk_…' },
  { id: 'mistral', name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', api: 'openai-completions', keyHint: '…' },
  { id: 'xai', name: 'xAI Grok', baseUrl: 'https://api.x.ai/v1', api: 'openai-completions', keyHint: 'xai-…' },
  { id: 'moonshotai', name: 'Moonshot Kimi', baseUrl: 'https://api.moonshot.cn/v1', api: 'openai-completions', keyHint: 'sk-…' },
  { id: 'zai', name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', api: 'openai-completions', keyHint: '…' },
  { id: 'qwen', name: '阿里云百炼 Qwen', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', api: 'openai-completions', keyHint: 'sk-…' },
  { id: 'minimax', name: 'MiniMax', baseUrl: 'https://api.minimax.chat/v1', api: 'openai-completions', keyHint: '…' },
  { id: 'siliconflow', name: '硅基流动 SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', api: 'openai-completions', keyHint: 'sk-…' },
  { id: 'together', name: 'Together AI', baseUrl: 'https://api.together.xyz/v1', api: 'openai-completions', keyHint: '…' },
  { id: 'fireworks', name: 'Fireworks AI', baseUrl: 'https://api.fireworks.ai/inference/v1', api: 'openai-completions', keyHint: 'fw_…' },
  { id: 'ollama', name: 'Ollama（本地）', baseUrl: 'http://localhost:11434/v1', api: 'openai-completions', keyHint: 'ollama', keyOptional: true },
  { id: 'lmstudio', name: 'LM Studio（本地）', baseUrl: 'http://localhost:1234/v1', api: 'openai-completions', keyHint: 'lm-studio', keyOptional: true },
  { id: 'custom', name: '自定义 Provider', baseUrl: '', api: 'openai-completions', custom: true },
];

const EXACT_MODELS = [
  // OpenAI
  { id: 'gpt-5.6-sol', name: 'GPT-5.6 Sol', contextWindow: 272000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', contextWindow: 272000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'gpt-5.6-terra', name: 'GPT-5.6 Terra', contextWindow: 272000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'gpt-5.5', name: 'GPT-5.5', contextWindow: 272000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'gpt-5.5-pro', name: 'GPT-5.5 Pro', contextWindow: 1050000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'gpt-5.4', name: 'GPT-5.4', contextWindow: 272000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'gpt-5.4-pro', name: 'GPT-5.4 Pro', contextWindow: 1050000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'gpt-5', name: 'GPT-5', contextWindow: 400000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'gpt-5-mini', name: 'GPT-5 Mini', contextWindow: 400000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'gpt-5-nano', name: 'GPT-5 Nano', contextWindow: 400000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'gpt-4.1', name: 'GPT-4.1', contextWindow: 1047576, maxTokens: 32768, reasoning: false, input: ['text', 'image'] },
  { id: 'gpt-4.1-mini', name: 'GPT-4.1 mini', contextWindow: 1047576, maxTokens: 32768, reasoning: false, input: ['text', 'image'] },
  { id: 'gpt-4o', name: 'GPT-4o', contextWindow: 128000, maxTokens: 16384, reasoning: false, input: ['text', 'image'] },
  { id: 'gpt-4o-mini', name: 'GPT-4o mini', contextWindow: 128000, maxTokens: 16384, reasoning: false, input: ['text', 'image'] },
  { id: 'o3', name: 'o3', contextWindow: 200000, maxTokens: 100000, reasoning: true, input: ['text', 'image'] },
  { id: 'o3-pro', name: 'o3 Pro', contextWindow: 200000, maxTokens: 100000, reasoning: true, input: ['text', 'image'] },
  { id: 'o4-mini', name: 'o4 mini', contextWindow: 200000, maxTokens: 100000, reasoning: true, input: ['text', 'image'] },

  // Anthropic
  { id: 'claude-sonnet-5.5', name: 'Claude Sonnet 5.5', contextWindow: 1000000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', contextWindow: 1000000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'claude-sonnet-4.6', name: 'Claude Sonnet 4.6', contextWindow: 1000000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5', contextWindow: 200000, maxTokens: 64000, reasoning: true, input: ['text', 'image'] },
  { id: 'claude-opus-5.5', name: 'Claude Opus 5.5', contextWindow: 1000000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'claude-opus-5', name: 'Claude Opus 5', contextWindow: 1000000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'claude-opus-4.8', name: 'Claude Opus 4.8', contextWindow: 1000000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'claude-opus-4.7', name: 'Claude Opus 4.7', contextWindow: 1000000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'claude-opus-4.6', name: 'Claude Opus 4.6', contextWindow: 1000000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { id: 'claude-opus-4.5', name: 'Claude Opus 4.5', contextWindow: 200000, maxTokens: 64000, reasoning: true, input: ['text', 'image'] },
  { id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', contextWindow: 200000, maxTokens: 64000, reasoning: true, input: ['text', 'image'] },

  // Google
  { id: 'gemini-4-argon', name: 'Gemini 4 Argon', contextWindow: 1048576, maxTokens: 32768, reasoning: true, input: ['text', 'image'] },
  { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', contextWindow: 1048576, maxTokens: 65536, reasoning: true, input: ['text', 'image'] },
  { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', contextWindow: 1048576, maxTokens: 65536, reasoning: true, input: ['text', 'image'] },
  { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview', contextWindow: 1048576, maxTokens: 65536, reasoning: true, input: ['text', 'image'] },
  { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', contextWindow: 1048576, maxTokens: 65536, reasoning: true, input: ['text', 'image'] },
  { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', contextWindow: 1048576, maxTokens: 65536, reasoning: true, input: ['text', 'image'] },

  // DeepSeek
  { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', contextWindow: 1048576, maxTokens: 384000, reasoning: true, input: ['text', 'image'], thinkingLevelMap: { minimal: null, low: 'low', medium: null, high: 'high', max: 'max' } },
  { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', contextWindow: 1048576, maxTokens: 384000, reasoning: true, input: ['text', 'image'], thinkingLevelMap: { minimal: null, low: 'low', medium: null, high: 'high', max: 'max' } },
  { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', contextWindow: 1000000, maxTokens: 384000, reasoning: true, input: ['text'] },
  { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', contextWindow: 1048576, maxTokens: 384000, reasoning: true, input: ['text'] },
  { id: 'deepseek-chat', name: 'DeepSeek V3', contextWindow: 128000, maxTokens: 16000, reasoning: false, input: ['text'] },
  { id: 'deepseek-reasoner', name: 'DeepSeek R1', contextWindow: 128000, maxTokens: 32000, reasoning: true, input: ['text'] },

  // Qwen
  { id: 'qwen3.8-max', name: 'Qwen3.8 Max', contextWindow: 1000000, maxTokens: 131072, reasoning: true, input: ['text', 'image'] },
  { id: 'qwen3.8-flash', name: 'Qwen3.8 Flash', contextWindow: 1000000, maxTokens: 131072, reasoning: true, input: ['text', 'image'] },
  { id: 'qwen3.7-max', name: 'Qwen3.7 Max', contextWindow: 1000000, maxTokens: 131072, reasoning: true, input: ['text'] },
  { id: 'qwen3-coder', name: 'Qwen3 Coder', contextWindow: 262144, maxTokens: 65536, reasoning: false, input: ['text'] },
  { id: 'qwen3-coder-next', name: 'Qwen3 Coder Next', contextWindow: 262144, maxTokens: 235929, reasoning: false, input: ['text'] },

  // Zhipu GLM
  { id: 'glm-5.3', name: 'GLM-5.3', contextWindow: 1000000, maxTokens: 131072, reasoning: true, input: ['text'] },
  { id: 'glm-5.2', name: 'GLM-5.2', contextWindow: 1000000, maxTokens: 131072, reasoning: true, input: ['text'] },
  { id: 'glm-4.7', name: 'GLM-4.7', contextWindow: 204800, maxTokens: 131072, reasoning: true, input: ['text'] },

  // Moonshot / Kimi
  { id: 'kimi-k2.7-code', name: 'Kimi K2.7 Code', contextWindow: 262144, maxTokens: 262144, reasoning: true, input: ['text', 'image'] },
  { id: 'kimi-k2.6', name: 'Kimi K2.6', contextWindow: 262144, maxTokens: 262144, reasoning: true, input: ['text', 'image'] },

  // xAI / Mistral / MiniMax
  { id: 'grok-4.7', name: 'Grok 4.7', contextWindow: 500000, maxTokens: 500000, reasoning: true, input: ['text', 'image'] },
  { id: 'grok-4.5', name: 'Grok 4.5', contextWindow: 500000, maxTokens: 500000, reasoning: true, input: ['text', 'image'] },
  { id: 'mistral-large-4', name: 'Mistral Large 4', contextWindow: 1048576, maxTokens: 262144, reasoning: true, input: ['text', 'image'] },
  { id: 'mistral-medium-2604', name: 'Mistral Medium 3.5', contextWindow: 262144, maxTokens: 262144, reasoning: true, input: ['text', 'image'] },
  { id: 'MiniMax-M3', name: 'MiniMax M3', contextWindow: 1000000, maxTokens: 524288, reasoning: true, input: ['text', 'image'] },
  { id: 'MiniMax-M3.1-Flash', name: 'MiniMax M3.1 Flash', contextWindow: 1000000, maxTokens: 524288, reasoning: true, input: ['text', 'image'] },
];

const FAMILY_MODELS = [
  { test: /^gpt-5\.(5|6)/, contextWindow: 272000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { test: /^gpt-5/, contextWindow: 400000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { test: /^gpt-4\.1/, contextWindow: 1047576, maxTokens: 32768, reasoning: false, input: ['text', 'image'] },
  { test: /^(gpt-4o|gpt-4-turbo)/, contextWindow: 128000, maxTokens: 16384, reasoning: false, input: ['text', 'image'] },
  { test: /^(o3|o4)/, contextWindow: 200000, maxTokens: 100000, reasoning: true, input: ['text', 'image'] },
  { test: /claude.*(4\.6|4\.7|4\.8|5)/, contextWindow: 1000000, maxTokens: 128000, reasoning: true, input: ['text', 'image'] },
  { test: /claude/, contextWindow: 200000, maxTokens: 64000, reasoning: true, input: ['text', 'image'] },
  { test: /gemini/, contextWindow: 1048576, maxTokens: 65536, reasoning: true, input: ['text', 'image'] },
  { test: /deepseek.*(v4|v4\.1)/, contextWindow: 1048576, maxTokens: 384000, reasoning: true, input: ['text', 'image'] },
  { test: /deepseek/, contextWindow: 128000, maxTokens: 32000, reasoning: true, input: ['text'] },
  { test: /qwen3\.(5|6|7|8)|qwen3-coder-flash/, contextWindow: 1000000, maxTokens: 131072, reasoning: true, input: ['text', 'image'] },
  { test: /qwen/, contextWindow: 262144, maxTokens: 65536, reasoning: false, input: ['text'] },
  { test: /glm-5/, contextWindow: 1000000, maxTokens: 131072, reasoning: true, input: ['text'] },
  { test: /glm/, contextWindow: 204800, maxTokens: 131072, reasoning: true, input: ['text'] },
  { test: /kimi|moonshot/, contextWindow: 262144, maxTokens: 262144, reasoning: true, input: ['text', 'image'] },
  { test: /grok/, contextWindow: 500000, maxTokens: 450000, reasoning: true, input: ['text', 'image'] },
  { test: /minimax/, contextWindow: 1000000, maxTokens: 524288, reasoning: true, input: ['text', 'image'] },
  { test: /mistral-large/, contextWindow: 1048576, maxTokens: 262144, reasoning: true, input: ['text', 'image'] },
  { test: /llama/, contextWindow: 131072, maxTokens: 16384, reasoning: false, input: ['text'] },
];

const FALLBACK = { contextWindow: 128000, maxTokens: 16384, reasoning: false, input: ['text'] };

export function providerPreset(id) {
  return PROVIDER_PRESETS.find((preset) => preset.id === id);
}

export function lookupModelMeta(modelId) {
  const raw = String(modelId || '').trim();
  const lower = raw.toLowerCase();
  const tail = lower.split('/').pop();
  const exact = EXACT_MODELS.find((model) => model.id.toLowerCase() === lower || model.id.toLowerCase() === tail);
  if (exact) return { ...exact, input: [...exact.input], source: 'pi-catalog', exact: true };
  const family = FAMILY_MODELS.find((model) => model.test.test(tail));
  if (family) {
    return {
      contextWindow: family.contextWindow,
      maxTokens: family.maxTokens,
      reasoning: family.reasoning,
      input: [...family.input],
      source: 'pi-catalog',
    };
  }
  return { ...FALLBACK, input: [...FALLBACK.input], source: 'fallback' };
}

export function providerModelLabel(model) {
  return model.name || model.id;
}
