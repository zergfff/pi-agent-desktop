import { invoke } from '@tauri-apps/api/core';
import { useStore } from './store';
import { request, fire, handleResponse } from './rpc';
import { buildPayload } from './messaging';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `m-${Date.now()}-${Math.random().toString(16).slice(2)}`);

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null) return [];
  return [value];
}

export function contentText(content) {
  if (typeof content === 'string') return content;
  return asArray(content)
    .map((block) => (typeof block === 'string' ? block : block?.text ?? block?.thinking ?? ''))
    .filter(Boolean)
    .join('\n');
}

export function toolText(result) {
  if (result == null) return '';
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) return result.map(toolText).join('\n');
  if (result.content) return contentText(result.content);
  if (result.error) return String(result.error);
  try {
    return JSON.stringify(result, null, 2);
  } catch {
    return String(result);
  }
}

export function normalizeHistory(messages) {
  const out = [];
  const tools = new Map();
  for (const message of messages || []) {
    const id = message.entryId || message.id || uid();
    if (message.role === 'user') {
      const blocks = [{ type: 'text', text: contentText(message.content) }];
      for (const part of asArray(message.content)) {
        if (part?.type === 'image' && part.data) {
          blocks.push({ type: 'image', data: part.data, mimeType: part.mimeType || 'image/png' });
        }
      }
      out.push({ id, role: 'user', blocks });
      continue;
    }
    if (message.role === 'assistant') {
      const blocks = [];
      for (const block of asArray(message.content)) {
        if (block?.type === 'text') blocks.push({ type: 'text', text: block.text || '' });
        else if (block?.type === 'thinking') blocks.push({ type: 'thinking', text: block.thinking || '' });
        else if (block?.type === 'toolCall') {
          const tool = {
            type: 'tool',
            callId: block.id || uid(),
            name: block.name || 'tool',
            args: block.arguments ?? null,
            status: 'running',
            output: null,
          };
          blocks.push(tool);
          tools.set(tool.callId, tool);
        }
      }
      out.push({ id, role: 'assistant', blocks });
      continue;
    }
    if (message.role === 'toolResult') {
      const callId = message.toolCallId || message.tool_call_id || message.id || uid();
      const tool = tools.get(callId);
      const patch = {
        status: message.isError ? 'error' : 'done',
        output: toolText(message),
      };
      if (tool) Object.assign(tool, patch);
      else out.push({ id, role: 'tool', blocks: [{ type: 'tool', callId, name: message.toolName || 'tool', args: null, ...patch }] });
    }
  }
  return out;
}

function modelPatch(state) {
  const model = state?.model;
  if (!model) return null;
  if (typeof model === 'string') {
    return { provider: state.provider, id: model };
  }
  return {
    provider: model.provider,
    id: model.id || model.modelId,
    name: model.name,
    contextWindow: model.contextWindow,
  };
}

function usageContext(usage, model) {
  if (!usage) return null;
  const tokens = usage.totalTokens || (usage.input || 0) + (usage.output || 0);
  const windowSize = model?.contextWindow || 0;
  return {
    tokens,
    window: windowSize,
    percent: windowSize ? (tokens / windowSize) * 100 : 0,
  };
}

export async function hydrate() {
  const st = useStore.getState();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const state = await request('get_state', {}, 15000);
      if (state) {
        const patch = modelPatch(state);
        if (patch) st.setModel(patch);
        if (state.thinkingLevel) st.setThinking(state.thinkingLevel);
        const model = state.model && typeof state.model === 'object' ? state.model : st.model;
        if (state.context) st.setContext(state.context);
        else if (model?.contextWindow) st.setContext({ tokens: 0, window: model.contextWindow, percent: 0 });
        if (state.stats) st.setStats(state.stats);
      }
      break;
    } catch (err) {
      if (attempt === 3) st.addLog({ stream: 'ui', line: `get_state: ${err.message}` });
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  try {
    const models = await request('get_available_models', {}, 15000);
    st.setModels(models?.models || []);
  } catch (err) {
    st.addLog({ stream: 'ui', line: `get_available_models: ${err.message}` });
  }
  try {
    const history = await request('get_messages', {}, 20000);
    st.setMessages(normalizeHistory(history?.messages || []));
  } catch (err) {
    st.addLog({ stream: 'ui', line: `get_messages: ${err.message}` });
  }
}

function promptWithContext(message, context) {
  return context ? `${message}\n\n${context}` : message;
}

export async function sendPrompt(text, images = [], context = '') {
  const value = text.trim();
  if (!value && !images.length) return;
  const st = useStore.getState();
  const isFirst = st.messages.length === 0;
  if (isFirst) st.touchSession({ title: (value || '图片').slice(0, 48) });
  st.addUser(value, images);
  st.beginAssistant();
  st.setStatus('running');
  const payload = { message: promptWithContext(value, context) };
  if (images.length) {
    payload.images = images.map((img) => ({
      type: 'image',
      data: img.data,
      mimeType: img.mimeType || 'image/png',
    }));
  }
  try {
    const res = await request('prompt', payload, 20000);
    if (res?.disposition === 'handled') {
      st.finishAssistant();
      st.setStatus('idle');
    }
  } catch (err) {
    if (!/超时/.test(err.message)) {
      st.setStatus('error', err.message);
      st.finishAssistant();
    } else {
      st.addLog({ stream: 'ui', line: 'prompt 已提交，等待 pi 事件…' });
    }
  }
}

export async function steerPrompt(text, images = [], context = '') {
  const value = text.trim();
  if (!value && !images.length) return;
  const st = useStore.getState();
  st.addUser(value, images);
  const payload = { message: promptWithContext(value, context) };
  if (images.length) {
    payload.images = images.map((img) => ({
      type: 'image',
      data: img.data,
      mimeType: img.mimeType || 'image/png',
    }));
  }
  try {
    await request('steer', payload, 15000);
  } catch (err) {
    st.addLog({ stream: 'ui', line: `steer: ${err.message}` });
  }
}

export async function abort() {
  try {
    await fire({ type: 'abort' });
  } catch (err) {
    useStore.getState().addLog({ stream: 'ui', line: `abort: ${err.message}` });
  }
}

export function answerExtension(id, payload) {
  return fire({ type: 'extension_ui_response', id, ...payload });
}

export function answerDialog(requestId, answer) {
  return fire({ type: 'ui_dialog_response', requestId, answer });
}

let lastForward = { text: '', at: 0 };

async function forwardFinalMessage() {
  const st = useStore.getState();
  const targets = (st.messagingTargets || []).filter((t) => t.enabled && t.url);
  if (!targets.length) return;
  const last = [...st.messages].reverse().find((m) => m.role === 'assistant');
  const text = (last?.blocks || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
  if (!text) return;
  const now = Date.now();
  if (text === lastForward.text && now - lastForward.at < 15000) return;
  lastForward = { text, at: now };
  const session = st.sessions.find((s) => s.id === st.activeSessionId);
  for (const target of targets) {
    invoke('http_post_json', {
      url: target.url,
      payload: buildPayload(target, text, {
        source: 'pi-agent',
        session: session?.title || '',
        timestamp: new Date().toISOString(),
      }),
    }).catch(() => {});
  }
}

export async function queuePrompt(text, images = []) {
  const st = useStore.getState();
  const clean = (text || '').trim();
  if (!clean && !images.length) return null;
  const id = st.addQueue(clean || '[图片]');
  try {
    const res = await request(
      'follow_up',
      { message: clean, images: images.map(({ data, mimeType }) => ({ type: 'image', data, mimeType })) },
      20000,
    );
    if (res?.disposition === 'handled') st.removeQueue(id);
    return res;
  } catch (err) {
    st.removeQueue(id);
    throw err;
  }
}

async function refillQueue(steering, followUp) {
  for (const message of steering || []) {
    await request('steer', { message }, 20000).catch(() => {});
  }
  for (const message of followUp || []) {
    await request('follow_up', { message }, 20000).catch(() => {});
  }
}

export async function steerQueued(id) {
  const st = useStore.getState();
  const item = st.queue.find((entry) => entry.id === id);
  if (!item) return;
  const cleared = await request('clear_queue', {}, 15000).catch(() => null);
  st.removeQueue(id);
  const remaining = st.queue.filter((entry) => entry.id !== id).map((entry) => entry.text);
  await refillQueue(cleared?.steering || [], remaining);
  await request('steer', { message: item.text }, 15000);
}

export async function removeQueued(id) {
  const st = useStore.getState();
  const item = st.queue.find((entry) => entry.id === id);
  if (!item) return;
  const cleared = await request('clear_queue', {}, 15000).catch(() => null);
  st.removeQueue(id);
  const remaining = st.queue.filter((entry) => entry.id !== id).map((entry) => entry.text);
  await refillQueue(cleared?.steering || [], remaining);
}

export function applyEvent(ev) {
  const st = useStore.getState();
  if (handleResponse(ev)) {
    return;
  }
  switch (ev?.type) {
    case 'ready':
      st.setConnected(true);
      st.setStatus('idle');
      hydrate();
      break;
    case 'queue_update':
      st.syncQueue(Array.isArray(ev.followUp) ? ev.followUp : []);
      break;
    case 'agent_start':
      st.setAgentActive(true);
      st.setRate(0);
      st.setStatus('running');
      break;
    case 'message_update': {
      const inner = ev.assistantMessageEvent || {};
      const type = ev.eventType || inner.type;
      const delta = ev.delta ?? inner.delta;
      if (type === 'text_delta') st.appendText(delta);
      else if (type === 'thinking_delta') st.appendThinking(delta);
      const ctx = usageContext(ev.usage, st.model);
      if (ctx) st.setContext(ctx);
      break;
    }
    case 'message_start': {
      if (ev.message?.role === 'assistant') {
        st.finishAssistant();
        st.beginAssistant();
      }
      break;
    }
    case 'message_end': {
      const message = ev.message;
      if (message?.role === 'user') {
        const text = contentText(message.content);
        const images = asArray(message.content)
          .filter((part) => part?.type === 'image' && part.data)
          .map((part) => ({ data: part.data, mimeType: part.mimeType || 'image/png' }));
        st.addUserFromRuntime(text, images);
        break;
      }
      if (message?.role === 'assistant') {
        st.finalizeAssistant(message);
        const ctx = usageContext(message.usage, st.model);
        if (ctx) st.setContext(ctx);
        if (message.usage?.output && message.durationMs) {
          st.setRate((message.usage.output / (message.durationMs / 1000)).toFixed(1));
        }
      }
      break;
    }
    case 'tool_execution_start':
      st.upsertTool({
        callId: ev.toolCallId,
        name: ev.toolName,
        args: ev.args,
        status: 'running',
        output: null,
      });
      break;
    case 'tool_execution_update':
      st.upsertTool({
        callId: ev.toolCallId,
        name: ev.toolName,
        args: ev.args,
        status: 'running',
        output: toolText(ev.partialResult),
      });
      break;
    case 'tool_execution_end':
      st.upsertTool({
        callId: ev.toolCallId,
        name: ev.toolName,
        status: ev.isError ? 'error' : 'done',
        output: toolText(ev.result),
        durationMs: ev.durationMs,
      });
      break;
    case 'agent_settled':
      st.setAgentActive(false);
      st.finishAssistant();
      st.setStatus('idle');
      st.clearDrained();
      forwardFinalMessage();
      request('get_state', {}, 10000).then((state) => {
        if (state?.stats) st.setStats(state.stats);
        const patch = modelPatch(state);
        if (patch) st.setModel(patch);
      }).catch(() => {});
      break;
    case 'agent_end': {
      st.setAgentActive(false);
      st.finishAssistant();
      st.setStatus('idle');
      const last = asArray(ev.messages).filter((m) => m?.role === 'assistant').pop();
      const ctx = usageContext(last?.usage, st.model);
      if (ctx) st.setContext(ctx);
      break;
    }
    case 'auto_retry_start':
      st.addLog({
        stream: 'ui',
        line: `重试 ${ev.attempt}/${ev.maxAttempts || ev.maxRetries || '?'}：${ev.errorMessage || ev.error || ''}`,
      });
      break;
    case 'extension_error':
      st.addLog({ stream: 'ui', line: `扩展错误（${ev.extensionPath || ev.event || 'unknown'}）：${ev.error}` });
      break;
    case 'extension_ui_request':
      st.handleExtensionUI(ev);
      break;
    case 'ui_dialog_request':
      st.setDialog(ev);
      break;
    case 'ui_dialog_closed':
      st.resolveDialog(ev.requestId);
      break;
    case 'session_info_changed':
      if (ev.name && st.activeSessionId) st.touchSession({ title: ev.name });
      break;
    case 'thinking_level_changed':
      if (ev.level) st.setThinking(ev.level);
      break;
    default:
      break;
  }
}
