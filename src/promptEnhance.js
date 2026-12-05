const STORAGE_KEY = 'pi-agent.prompt-enhance.v1';

const COMMON_RULES = `你是一个提示词编辑器，不是任务执行者。把用户草稿改写成更清晰、更可执行的提示词，只输出改写后的提示词本身，不要回答问题、不要解释、不要加引号或代码围栏。

通用要求：
- 保留原语言：中文输入输出中文，英文输入输出英文，混排保持混排。
- 保留原意、技术名词、路径、代码、@文件引用和 /命令，不要删除或改写这些内容。
- 补全目标、范围、必要上下文、约束和期望输出；信息不足时不要编造事实，可以保留原表述。
- 删除空话、重复和无关要求；已经清楚的草稿只做轻度润色，长度约为原文的 1–2 倍。
- 不要以未完成的列表、悬空冒号或“待补充”结尾。`;

const MODEL_RULES = {
  deepseek: `面向 DeepSeek 模型：使用明确、紧凑的结构；技术任务保留关键推理步骤、边界条件和验收点；避免冗长的角色扮演和空泛形容词。`,
  openai: `面向 OpenAI / GPT 模型：把目标、输入、约束、输出格式和验收标准写清楚；优先使用可验证的动词和具体条件，避免含糊的“尽量”“适当”。`,
  anthropic: `面向 Claude 模型：补充必要的角色、上下文、任务边界和示例；保留细微的约束和例外情况；结构只做到任务需要的程度，不要过度模板化。`,
  google: `面向 Gemini / Google 模型：先写目标和交付物，再写关键约束；保持简洁直接，避免重复背景和过度展开。`,
  qwen: `面向 Qwen / 通义模型：中英文术语按原样保留，代码、命令和文件路径逐字保留；用短标题和列表组织复杂任务，明确最终输出。`,
  default: `面向通用大模型：明确任务、上下文、约束和期望产出；结构清晰但不要堆砌模板；优先保留原文中真正影响结果的细节。`,
};

function familyOf(model) {
  const value = `${model?.provider || ''} ${model?.id || ''} ${model?.name || ''}`.toLowerCase();
  if (value.includes('deepseek')) return 'deepseek';
  if (value.includes('claude') || value.includes('anthropic')) return 'anthropic';
  if (value.includes('gemini') || value.includes('google')) return 'google';
  if (value.includes('qwen') || value.includes('通义')) return 'qwen';
  if (value.includes('gpt') || value.includes('openai')) return 'openai';
  return 'default';
}

export function promptEnhanceKey(model) {
  if (!model) return '';
  return `${model.provider || 'provider'}/${model.id || model.name || 'model'}`;
}

export function defaultPromptEnhance(model) {
  return `${COMMON_RULES}\n\n${MODEL_RULES[familyOf(model)] || MODEL_RULES.default}`;
}

export function loadPromptEnhanceMap() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function promptEnhanceFor(model) {
  const key = promptEnhanceKey(model);
  const custom = key ? loadPromptEnhanceMap()[key] : '';
  return typeof custom === 'string' && custom.trim() ? custom : defaultPromptEnhance(model);
}

export function savePromptEnhance(model, prompt) {
  const key = promptEnhanceKey(model);
  if (!key) return;
  const map = loadPromptEnhanceMap();
  const value = String(prompt || '').trim();
  if (value) map[key] = value;
  else delete map[key];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
}

export function resetPromptEnhance(model) {
  const key = promptEnhanceKey(model);
  if (!key) return;
  const map = loadPromptEnhanceMap();
  delete map[key];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
}
