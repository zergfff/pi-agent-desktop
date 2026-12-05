export function buildPayload(target, text, meta = {}) {
  const type = target?.type || '自定义 Webhook';
  if (type === 'Telegram Bot') {
    return { chat_id: target.chatId || '', text };
  }
  if (type === 'Discord Webhook') {
    return { content: text, username: 'PI Agent' };
  }
  if (type === 'Slack Webhook') {
    return { text };
  }
  if (type === '企业微信机器人') {
    return { msgtype: 'text', text: { content: text } };
  }
  if (type === '飞书机器人') {
    return { msg_type: 'text', content: { text } };
  }
  return {
    text,
    content: text,
    source: 'pi-agent',
    timestamp: new Date().toISOString(),
    ...meta,
  };
}
