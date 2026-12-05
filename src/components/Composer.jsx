import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, AtSign, Check, ChevronDown, ClipboardList, Command, CornerUpRight, Layers3, Loader2, Mic, Plus, Sparkles, Square, Target, Undo2, X } from 'lucide-react';
import { useStore } from '../store';
import { sendPrompt, steerPrompt, abort, queuePrompt, steerQueued, removeQueued } from '../agent';
import { request } from '../rpc';
import { invoke } from '@tauri-apps/api/core';
import ModelPicker from './ModelPicker';
import QueuedMessages from './QueuedMessages';
import FileMentionMenu from './FileMentionMenu';
import { promptEnhanceFor } from '../promptEnhance';
import { extractUrls, normalizeUrl } from '../url';

const THINKING_LEVELS = [
  ['off', '关闭'],
  ['minimal', '最小'],
  ['low', '低'],
  ['medium', '中'],
  ['high', '高'],
  ['xhigh', '极高'],
  ['max', '最高'],
];

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

const TEMPLATE_GROUPS = [
  {
    id: 'office',
    label: '日常办公',
    items: [
      { label: '数据报告', text: '帮我把这份销售数据生成一个分析报告，包含图表' },
      { label: '图片归档', text: '整理 Downloads 文件夹里的图片，按日期分类' },
      { label: '纪要转 PPT', text: '根据这份会议纪要生成一个 PPT' },
      { label: '简历提取表格', text: '分析这份简历，提取关键信息生成表格' },
    ],
  },
  {
    id: 'code',
    label: '代码开发',
    items: [
      { label: '项目体检', text: '阅读当前项目，列出最需要修复的 3 个问题' },
      { label: '补测试', text: '为这个功能补上测试并运行，确认全部通过' },
      { label: '代码解释', text: '解释这段代码，并给出可执行的优化建议' },
    ],
  },
  {
    id: 'design',
    label: '设计创意',
    items: [
      { label: '网页原型', text: '把这个想法做成一个可交互的网页原型' },
      { label: 'PPT 大纲', text: '生成一份 8 页的汇报 PPT 大纲' },
      { label: '产品文案', text: '为这个产品写一段有画面感的介绍文案' },
    ],
  },
];

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

export default function Composer() {
  const [text, setText] = useState(() => {
    const state = useStore.getState();
    return state.drafts?.[state.activeSessionId] || '';
  });
  const [images, setImages] = useState([]);
  const [levelOpen, setLevelOpen] = useState(false);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionFiles, setMentionFiles] = useState([]);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionLoading, setMentionLoading] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [enhanceUndo, setEnhanceUndo] = useState(null);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashCommands, setSlashCommands] = useState([]);
  const [listening, setListening] = useState(false);
  const [templateGroup, setTemplateGroup] = useState('office');
  const [templatePeek, setTemplatePeek] = useState('');
  const [dragging, setDragging] = useState(false);
  const recognitionRef = useRef(null);
  const mentionPos = useRef(0);
  const ref = useRef(null);
  const textRef = useRef('');
  const fileRef = useRef(null);
  const activeId = useStore((s) => s.activeSessionId);
  const sessionRef = useRef(activeId);
  const suppressDraft = useRef(false);
  const status = useStore((s) => s.status);
  const connected = useStore((s) => s.connected);
  const model = useStore((s) => s.model);
  const hasMessages = useStore((s) => s.messages.length > 0);
  const draft = useStore((s) => s.draft);
  const queue = useStore((s) => s.queue);
  const extensionWidget = useStore((s) => s.extensionWidget);
  const extensionStatus = useStore((s) => s.extensionStatus);
  const planActive = Boolean(extensionStatus?.['plan-mode']);
  const thinkingLevel = useStore((s) => s.thinkingLevel) || 'medium';
  const setThinking = useStore((s) => s.setThinking);
  const thinkingLabel = THINKING_LEVELS.find(([id]) => id === thinkingLevel)?.[1] || thinkingLevel;
  const running = status === 'running';

  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    request('get_commands', {}, 15000)
      .then((data) => {
        if (!cancelled) setSlashCommands(Array.isArray(data?.commands) ? data.commands : []);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [connected]);

  useEffect(() => {
    const match = /^\/([^\s]*)$/.exec(text);
    setSlashOpen(Boolean(match && slashCommands.length));
    setSlashQuery(match ? match[1] : '');
    setSlashIndex(0);
  }, [text, slashCommands.length]);

  const filteredSlash = useMemo(() => {
    const query = slashQuery.toLowerCase();
    return slashCommands
      .filter((command) => !query || `${command.name} ${command.description || ''}`.toLowerCase().includes(query))
      .slice(0, 12);
  }, [slashCommands, slashQuery]);

  const pickSlash = useCallback((command) => {
    if (!command) return;
    setText(`/${command.name} `);
    setSlashOpen(false);
    requestAnimationFrame(() => {
      ref.current?.focus();
      const end = ref.current?.value.length || 0;
      ref.current?.setSelectionRange(end, end);
    });
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  useEffect(() => () => recognitionRef.current?.abort?.(), []);

  useEffect(() => {
    if (sessionRef.current === activeId) return;
    const previous = sessionRef.current;
    useStore.getState().saveDraft(previous, textRef.current);
    sessionRef.current = activeId;
    suppressDraft.current = true;
    setText(useStore.getState().drafts?.[activeId] || '');
    setImages([]);
    setSlashOpen(false);
    setMentionOpen(false);
    setTemplatePeek('');
    requestAnimationFrame(() => {
      suppressDraft.current = false;
    });
  }, [activeId]);

  useEffect(() => {
    if (!activeId || suppressDraft.current) return undefined;
    const timer = setTimeout(() => {
      useStore.getState().saveDraft(activeId, text);
    }, 200);
    return () => clearTimeout(timer);
  }, [text, activeId]);

  useEffect(() => {
    textRef.current = text;
    if (enhanceUndo && text !== enhanceUndo.result) setEnhanceUndo(null);
  }, [text, enhanceUndo]);

  useEffect(() => {
    setEnhanceUndo(null);
  }, [model?.provider, model?.id]);

  useEffect(() => {
    if (!draft) return;
    setText(draft);
    useStore.getState().setDraft('');
    requestAnimationFrame(() => ref.current?.focus());
  }, [draft]);

  useEffect(() => {
    const append = (fragment, block = false) => {
      const value = String(fragment || '').trim();
      if (!value) return;
      setText((previous) => {
        const base = String(previous || '').replace(/\s+$/, '');
        if (!base) return block ? `${value}\n` : `${value} `;
        return block ? `${base}\n\n${value}\n` : `${base} ${value} `;
      });
      requestAnimationFrame(() => ref.current?.focus());
    };
    const onQuote = (event) => {
      const value = String(event.detail || '').trim();
      if (!value) return;
      const quoted = value.split(/\r?\n/).map((line) => `> ${line}`).join('\n');
      append(quoted, true);
    };
    const onInsert = (event) => append(String(event.detail || ''), false);
    window.addEventListener('pi:quote', onQuote);
    window.addEventListener('pi:insert', onInsert);
    return () => {
      window.removeEventListener('pi:quote', onQuote);
      window.removeEventListener('pi:insert', onInsert);
    };
  }, []);

  const submit = async () => {
    if ((!text.trim() && !images.length) || status === 'starting') return;
    const value = text;
    const attached = images;
    setText('');
    setImages([]);
    useStore.getState().saveDraft(activeId, '');
    const urls = extractUrls(value);
    const asksToOpen = /(打开|访问|浏览|看看|open|visit|browse)/i.test(value);
    const asksToRead = /(看|读|新闻|头条|内容|文章|总结|摘要|介绍|讲讲|浏览|访问|打开)/i.test(value);
    const refusesToOpen = /(不要|别|不用|不需要).{0,6}(打开|访问|浏览)/i.test(value);
    const refusesToRead = /(不要|别|不用|不需要).{0,8}(抓取|读取|获取|浏览|打开)/i.test(value);
    let context = '';
    const target = urls.length ? (normalizeUrl(urls[0]) || urls[0]) : '';
    if (target && asksToOpen && !refusesToOpen) {
      useStore.getState().openInBrowser(target);
    }
    if (target && asksToRead && !refusesToRead) {
      try {
        const page = await invoke('fetch_url', { url: target, maxChars: 16000 });
        const title = String(page?.title || '').trim();
        const body = String(page?.text || '').trim();
        if (body) {
          context = [
            '[网页正文：桌面宿主已自动读取，请直接基于以下内容回答，不要声称没有网页浏览工具]',
            `URL: ${page?.url || target}`,
            title ? `标题: ${title}` : '',
            '',
            body,
            '[网页正文结束]',
          ].filter((line) => line !== '').join('\n');
          useStore.getState().addLog({
            stream: 'ui',
            line: `已读取网页 ${target}（${body.length} 字符）`,
          });
        }
      } catch (err) {
        useStore.getState().addLog({
          stream: 'ui',
          line: `读取网页失败 ${target}：${err?.message || err}`,
        });
      }
    }
    if (running) {
      await steerPrompt(value, attached, context);
      return;
    }
    await sendPrompt(value, attached, context);
  };

  const enqueue = async () => {
    if ((!text.trim() && !images.length) || status === 'starting') return;
    const value = text;
    const attached = images;
    setText('');
    setImages([]);
    useStore.getState().saveDraft(activeId, '');
    try {
      await queuePrompt(value, attached);
    } catch (err) {
      setText(value);
      setImages(attached);
      useStore.getState().addLog({ stream: 'ui', line: `排队失败：${err.message || err}` });
    }
  };

  const handleSteerQueued = async (id) => {
    try {
      await steerQueued(id);
    } catch (err) {
      useStore.getState().addLog({ stream: 'ui', line: `引导排队消息失败：${err.message || err}` });
    }
  };

  const handleRemoveQueued = async (id) => {
    try {
      await removeQueued(id);
    } catch (err) {
      useStore.getState().addLog({ stream: 'ui', line: `删除排队消息失败：${err.message || err}` });
    }
  };

  const handleEditQueued = async (id) => {
    const item = queue.find((entry) => entry.id === id);
    if (!item) return;
    setText(item.text || '');
    requestAnimationFrame(() => ref.current?.focus());
    try {
      await removeQueued(id);
    } catch (err) {
      useStore.getState().addLog({ stream: 'ui', line: `编辑排队消息失败：${err.message || err}` });
    }
  };

  const togglePlan = async () => {
    try {
      await request('prompt', { message: '/plan' }, 15000);
    } catch (err) {
      useStore.getState().addLog({ stream: 'ui', line: `计划模式不可用：${err.message || err}` });
    }
  };

  const canEnhance = Boolean(
    text.trim() && !text.trim().startsWith('/') && model?.provider && model?.id && !enhancing,
  );

  const enhanceDraft = async () => {
    const original = text;
    if (!original.trim() || original.trim().startsWith('/')) return;
    if (!model?.provider || !model?.id) {
      useStore.getState().addLog({ stream: 'ui', line: '增强提示词：请先选择一个模型' });
      return;
    }
    setEnhancing(true);
    try {
      const result = await invoke('enhance_prompt', {
        provider: model.provider,
        modelId: model.id,
        text: original,
        systemPrompt: promptEnhanceFor(model),
      });
      const enhanced = String(result?.text || '').trim();
      if (!enhanced) throw new Error('模型返回了空内容');
      if (textRef.current !== original) {
        useStore.getState().addLog({ stream: 'ui', line: '提示词已增强，但草稿已变化，结果已丢弃' });
        return;
      }
      setText(enhanced);
      setEnhanceUndo({ original, result: enhanced });
      requestAnimationFrame(() => ref.current?.focus());
    } catch (err) {
      useStore.getState().addLog({ stream: 'ui', line: `增强提示词失败：${err?.message || err}` });
    } finally {
      setEnhancing(false);
    }
  };

  const undoEnhance = () => {
    if (!enhanceUndo) return;
    setText(enhanceUndo.original);
    setEnhanceUndo(null);
    requestAnimationFrame(() => ref.current?.focus());
  };

  const openMention = async () => {
    const root = useStore.getState().rpiInfo?.workspace;
    if (!root) return;
    mentionPos.current = ref.current?.selectionStart ?? text.length;
    setMentionOpen(true);
    setMentionQuery('');
    setMentionLoading(true);
    try {
      const files = await invoke('list_artifacts', { root, limit: 800 });
      setMentionFiles(files.map((file) => ({
        ...file,
        rel: file.path.slice(root.length).replace(/^[\\/]+/, '').replace(/\\/g, '/'),
      })));
    } catch (err) {
      useStore.getState().addLog({ stream: 'ui', line: `读取工作区文件失败：${err.message || err}` });
    } finally {
      setMentionLoading(false);
    }
  };

  const pickMention = (file) => {
    const token = `@${file.rel} `;
    const pos = mentionPos.current;
    setText((prev) => prev.slice(0, pos) + token + prev.slice(pos));
    setMentionOpen(false);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(pos + token.length, pos + token.length);
    });
  };

  const onKeyDown = (e) => {
    if (slashOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashIndex((index) => Math.min(index + 1, filteredSlash.length - 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashIndex((index) => Math.max(index - 1, 0));
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        pickSlash(filteredSlash[slashIndex] || filteredSlash[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashOpen(false);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const addImages = async (files) => {
    const room = MAX_IMAGES - images.length;
    const next = [];
    for (const file of Array.from(files || []).slice(0, room)) {
      if (!file.type.startsWith('image/')) continue;
      if (file.size > MAX_IMAGE_BYTES) {
        useStore.getState().addLog({ stream: 'ui', line: `图片过大（>${MAX_IMAGE_BYTES / 1024 / 1024}MB）：${file.name}` });
        continue;
      }
      try {
        const dataUrl = await readFile(file);
        const comma = dataUrl.indexOf(',');
        next.push({
          name: file.name,
          mimeType: file.type || 'image/png',
          data: dataUrl.slice(comma + 1),
          preview: dataUrl,
        });
      } catch (err) {
        useStore.getState().addLog({ stream: 'ui', line: `读取图片失败：${err.message || err}` });
      }
    }
    if (next.length) setImages((prev) => [...prev, ...next].slice(0, MAX_IMAGES));
  };

  const pickImages = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    await addImages(files);
  };

  const onPaste = async (event) => {
    const imageFiles = Array.from(event.clipboardData?.items || [])
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (!imageFiles.length) return;
    event.preventDefault();
    await addImages(imageFiles);
  };

  const onDrop = async (event) => {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer?.files || []);
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (images.length) await addImages(images);
    const others = files.filter((file) => !file.type.startsWith('image/'));
    const paths = others.map((file) => file.path).filter(Boolean);
    if (paths.length) {
      window.dispatchEvent(new CustomEvent('pi:insert', { detail: paths.map((path) => `@${path}`).join(' ') }));
    } else if (others.length) {
      useStore.getState().addLog({ stream: 'ui', line: '拖拽文件需要 WebView2 暴露本地路径；也可以点击 @ 引用工作区文件。' });
    }
  };

  const toggleVoice = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      useStore.getState().addLog({ stream: 'ui', line: '当前 WebView2 不支持浏览器语音识别；请使用系统听写或安装支持 SpeechRecognition 的运行时。' });
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const recognition = new SpeechRecognition();
    const base = textRef.current;
    recognition.lang = 'zh-CN';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      let transcript = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        transcript += event.results[index][0]?.transcript || '';
      }
      if (transcript) {
        const separator = base && !/\s$/.test(base) ? ' ' : '';
        setText(`${base}${separator}${transcript}`);
      }
    };
    recognition.onerror = (event) => {
      setListening(false);
      if (event.error !== 'aborted' && event.error !== 'no-speech') {
        useStore.getState().addLog({ stream: 'ui', line: `语音识别失败：${event.error}` });
      }
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch (err) {
      setListening(false);
      useStore.getState().addLog({ stream: 'ui', line: `启动语音识别失败：${err?.message || err}` });
    }
  };

  const activeTemplates = TEMPLATE_GROUPS.find((group) => group.id === templateGroup) || TEMPLATE_GROUPS[0];

  return (
    <div className="composer-wrap">
      {extensionWidget?.length ? (
        <div className="extension-widget">
          {extensionWidget.map((line, i) => <div key={i}>{line}</div>)}
        </div>
      ) : null}
      <QueuedMessages items={queue} busy={running} onSteer={handleSteerQueued} onRemove={handleRemoveQueued} onEdit={handleEditQueued} />
      {!hasMessages ? (
        <div className="prompt-templates" onMouseLeave={() => setTemplatePeek('')}>
          <div className="prompt-template-tabs" role="tablist" aria-label="提示词模板场景">
            {TEMPLATE_GROUPS.map((group) => (
              <button
                key={group.id}
                type="button"
                className={`prompt-template-tab ${group.id === templateGroup ? 'active' : ''}`}
                onClick={() => {
                  setTemplateGroup(group.id);
                  setTemplatePeek('');
                }}
              >
                {group.label}
              </button>
            ))}
          </div>
          <div className="prompt-template-chips">
            {activeTemplates.items.map((item) => (
              <button
                key={item.label}
                type="button"
                className="prompt-template-chip"
                onMouseEnter={() => setTemplatePeek(item.text)}
                onFocus={() => setTemplatePeek(item.text)}
                onClick={() => {
                  setText((previous) => {
                    const base = previous.trimEnd();
                    return base ? `${base}\n\n${item.text}` : item.text;
                  });
                  setTemplatePeek('');
                  requestAnimationFrame(() => ref.current?.focus());
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
          {templatePeek ? <div className="prompt-template-peek">{templatePeek}</div> : null}
        </div>
      ) : null}
      {mentionOpen ? (
        <FileMentionMenu
          files={mentionFiles}
          query={mentionQuery}
          onQuery={setMentionQuery}
          onPick={pickMention}
          onClose={() => setMentionOpen(false)}
          loading={mentionLoading}
        />
      ) : null}
      {slashOpen ? (
        <>
          <div className="popover-mask" onClick={() => setSlashOpen(false)} />
          <div className="mention-menu slash-menu">
            <div className="slash-head">
              <span><Command size={12} /> 斜杠命令</span>
              <small>↑↓ 选择 · Enter 插入 · Esc 关闭</small>
            </div>
            <div className="mention-list">
              {filteredSlash.map((command, index) => (
                <button
                  key={`${command.source}:${command.name}`}
                  className={`mention-row slash-row ${index === slashIndex ? 'active' : ''}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pickSlash(command)}
                  title={command.description || command.name}
                >
                  <span className="slash-name">/{command.name}</span>
                  <small>{command.description || '无描述'}</small>
                  <span className="pill">{command.source || 'command'}</span>
                </button>
              ))}
              {!filteredSlash.length ? <div className="model-empty">没有匹配的命令。可在技能与工具页查看已加载的命令。</div> : null}
            </div>
          </div>
        </>
      ) : null}
      <div
        className={`composer ${running ? 'running' : ''} ${dragging ? 'dragging' : ''}`}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
        }}
        onDrop={onDrop}
      >
        {images.length ? (
          <div className="composer-attachments">
            {images.map((img, i) => (
              <div key={`${img.name}-${i}`} className="attach-chip">
                <img src={img.preview} alt={img.name} />
                <span>{img.name}</span>
                <button onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== i))} title="移除">
                  <X size={11} />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        <div className="composer-input">
          <textarea
            ref={ref}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            placeholder={connected ? (hasMessages ? '调整或继续' : '今天想做什么？') : '正在连接 pi…'}
            rows={1}
            spellCheck={false}
            disabled={status === 'starting'}
          />
        </div>
        <div className="composer-toolbar">
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={pickImages} />
          <button className="composer-plus" onClick={() => fileRef.current?.click()} title="添加图片（支持 Ctrl+V 粘贴）">
            <Plus size={16} />
          </button>
          <button className="composer-plus" onClick={openMention} title="引用文件">
            <AtSign size={15} />
          </button>
          <button className={`composer-plan ${planActive ? 'active' : ''}`} onClick={togglePlan} title="计划模式：只读探索">
            <ClipboardList size={13} /> 计划
          </button>
          <button
            className="composer-plan"
            title="目标模式：设置一个持续目标"
            onClick={() => {
              setText((prev) => {
                const value = prev.trim();
                if (value.startsWith('/goal')) return prev;
                return value ? `/goal ${value}` : '/goal ';
              });
              requestAnimationFrame(() => ref.current?.focus());
            }}
          >
            <Target size={13} /> 目标
          </button>
          <div className="composer-right">
            <ModelPicker />
            <div className="composer-mode-wrap">
              <button className="composer-mode" title={`推理强度：${thinkingLabel}`} onClick={() => setLevelOpen((v) => !v)}>
                <span>{thinkingLabel}</span>
                <ChevronDown size={12} className={levelOpen ? 'open' : ''} />
              </button>
              {levelOpen ? (
                <>
                  <div className="popover-mask" onClick={() => setLevelOpen(false)} />
                  <div className="thinking-menu">
                    <div className="thinking-menu-head">
                      <span>推理强度</span>
                    </div>
                    {THINKING_LEVELS.map(([id, label]) => (
                      <button
                        key={id}
                        className={id === thinkingLevel ? 'active' : ''}
                        onClick={async () => {
                          setLevelOpen(false);
                          try {
                            await request('set_thinking_level', { level: id }, 10000);
                            setThinking(id);
                          } catch (err) {
                            useStore.getState().addLog({ stream: 'ui', line: `set_thinking_level: ${err.message}` });
                          }
                        }}
                      >
                        <span>{label}</span>
                        {id === thinkingLevel ? <Check size={12} /> : null}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
            <button
              className={`composer-enhance ${enhanceUndo ? 'active' : ''}`}
              onClick={enhanceUndo ? undoEnhance : enhanceDraft}
              disabled={!enhanceUndo && !canEnhance}
              title={enhanceUndo
                ? '恢复增强前的提示词'
                : !text.trim()
                  ? '增强提示词：先输入草稿'
                  : text.trim().startsWith('/')
                    ? '斜杠命令不参与增强'
                    : `增强提示词 · 当前使用 ${model?.name || model?.id || '模型'} 的增强规则`}
            >
              {enhancing
                ? <Loader2 size={14} className="spin" />
                : enhanceUndo
                  ? <Undo2 size={14} />
                  : <Sparkles size={14} />}
            </button>
            <button className={`composer-mic ${listening ? 'active' : ''}`} onClick={toggleVoice} title={listening ? '停止语音输入' : '语音输入（浏览器 SpeechRecognition）'}><Mic size={15} /></button>
            {running ? (
              text.trim() || images.length ? (
                <>
                  <button
                    className="composer-steer"
                    onClick={submit}
                    disabled={!text.trim() && !images.length}
                    title="引导当前运行"
                  >
                    <CornerUpRight size={14} />
                  </button>
                  <button
                    className="composer-queue"
                    onClick={enqueue}
                    disabled={!text.trim() && !images.length}
                    title="排队消息"
                  >
                    <Layers3 size={14} />
                  </button>
                </>
              ) : (
                <button className="composer-send stop" onClick={abort} title="停止"><Square size={10} fill="currentColor" /></button>
              )
            ) : (
              <button className="composer-send" onClick={submit} disabled={(!text.trim() && !images.length) || status === 'starting'} title="发送">
                <ArrowUp size={15} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
