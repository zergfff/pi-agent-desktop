import { useMemo } from 'react';
import hljs from 'highlight.js';
import 'highlight.js/styles/github-dark.css';

const LANGUAGES = {
  py: 'python',
  pyw: 'python',
  pyi: 'python',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  rs: 'rust',
  go: 'go',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  php: 'php',
  lua: 'lua',
  r: 'r',
  dart: 'dart',
  scala: 'scala',
  sql: 'sql',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  ps1: 'powershell',
  bat: 'dos',
  cmd: 'dos',
  json: 'json',
  jsonc: 'json',
  ipynb: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  inf: 'ini',
  conf: 'ini',
  html: 'xml',
  htm: 'xml',
  xml: 'xml',
  svg: 'xml',
  vue: 'xml',
  svelte: 'xml',
  css: 'css',
  scss: 'scss',
  less: 'less',
  md: 'markdown',
  markdown: 'markdown',
  diff: 'diff',
  patch: 'diff',
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  gradle: 'groovy',
  groovy: 'groovy',
  cmake: 'cmake',
  tex: 'latex',
  proto: 'protobuf',
};

const BASENAMES = {
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  cmakelists: 'cmake',
};

export function languageForPath(path = '') {
  const name = String(path).replace(/\\/g, '/').split('/').pop() || '';
  const basename = name.toLowerCase();
  if (BASENAMES[basename]) return BASENAMES[basename];
  const ext = basename.includes('.') ? basename.split('.').pop() : '';
  const language = LANGUAGES[ext];
  return language && hljs.getLanguage(language) ? language : '';
}

export function isCodePath(path = '') {
  return Boolean(languageForPath(path));
}

export default function CodePreview({ path, text }) {
  const language = languageForPath(path);
  const code = text || '';
  const tooLarge = code.length > 500_000;
  const highlighted = useMemo(() => {
    if (!language || tooLarge || !code) return '';
    try {
      return hljs.highlight(code, { language, ignoreIllegals: true }).value;
    } catch {
      return '';
    }
  }, [code, language, tooLarge]);

  if (!highlighted) {
    return (
      <div className="preview-code-wrap">
        <pre className="preview-code preview-code-plain">{code || '读取中…'}</pre>
        {tooLarge ? <div className="preview-code-note">文件较大，已关闭语法高亮</div> : null}
      </div>
    );
  }

  return (
    <div className="preview-code-wrap">
      <pre className="preview-code">
        <code
          className={`hljs language-${language}`}
          dangerouslySetInnerHTML={{ __html: highlighted }}
        />
      </pre>
    </div>
  );
}
