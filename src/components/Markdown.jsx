import { useEffect, useMemo, useRef } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js';
import { useStore } from '../store';
import { normalizeUrl } from '../url';
import 'highlight.js/styles/github-dark.css';

marked.setOptions({ gfm: true, breaks: true });

// GFM autolinks swallow trailing Chinese punctuation and explanatory text into
// the href (e.g. `https://example.com，不要运行`). Keep the URL token itself
// clean so the rest of the sentence remains ordinary text.
marked.use({
  tokenizer: {
    url(src) {
      const cap = this.rules.inline.url.exec(src);
      if (!cap) return false;
      if (cap[2] === '@') return false;
      let raw = cap[0];
      const stop = raw.search(/[，。；：、！？（）【】《》"'`\s]/u);
      if (stop > 0) raw = raw.slice(0, stop);
      raw = raw.replace(/[)\]}>.,;:!?]+$/g, '');
      if (!raw) return false;
      const href = cap[1] === 'www.' ? `http://${raw}` : raw;
      return {
        type: 'link',
        raw,
        text: raw,
        href,
        tokens: [{ type: 'text', raw, text: raw }],
      };
    },
  },
  hooks: {
    preprocess(markdown) {
      return String(markdown || '')
        .replace(/@url:\s*`([^`]+)`/gi, '$1')
        .replace(/@url:\s*(https?:\/\/[^\s`]+)/gi, '$1');
    },
  },
});

export default function Markdown({ text }) {
  const ref = useRef(null);
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text || '')), [text]);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    root.querySelectorAll('pre').forEach((pre) => {
      if (pre.closest('.md-code')) return;
      const code = pre.querySelector('code');
      if (!code) return;
      let language = '';
      for (const cls of [...code.classList]) {
        if (cls.startsWith('language-')) {
          language = cls.slice(9);
          break;
        }
      }
      if (language && !hljs.getLanguage(language)) {
        code.classList.remove(`language-${language}`);
        language = '';
      }
      if (!code.dataset.highlighted) {
        try {
          hljs.highlightElement(code);
          code.dataset.highlighted = '1';
        } catch {
          /* ignore */
        }
      }

      const wrapper = document.createElement('div');
      wrapper.className = 'md-code';
      const head = document.createElement('div');
      head.className = 'md-code-head';
      const label = document.createElement('span');
      label.className = 'md-code-lang';
      label.textContent = language ? language.toUpperCase() : 'CODE';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'md-code-copy';
      copy.title = '复制代码';
      copy.textContent = '复制';
      copy.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        try {
          await navigator.clipboard.writeText(code.innerText || code.textContent || '');
          useStore.getState().pushToast('代码已复制');
        } catch {
          useStore.getState().pushToast('复制失败');
        }
      });
      head.append(label, copy);
      pre.parentNode.insertBefore(wrapper, pre);
      wrapper.append(head, pre);
    });
  }, [html]);
  return <div className="md" ref={ref} onClick={(event) => {
    const anchor = event.target.closest?.('a');
    if (!anchor) return;
    const href = normalizeUrl(anchor.getAttribute('href') || '') || '';
    if (!/^https?:\/\//i.test(href)) return;
    event.preventDefault();
    useStore.getState().openInBrowser(href);
  }} dangerouslySetInnerHTML={{ __html: html }} />;
}
