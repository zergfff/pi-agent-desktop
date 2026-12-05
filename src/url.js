const TRAILING_PUNCTUATION = /[)\]}>.,;:!?，。；：、！？）】》"'`]+$/u;

function stripWrapping(value) {
  return String(value || '')
    .trim()
    .replace(/^`+|`+$/g, '')
    .replace(/^@url:\s*/i, '')
    .replace(/^[\[<(]+/, '')
    .replace(/[\]>)]+$/, '');
}

function trimUrl(value) {
  let url = stripWrapping(value);
  const stop = url.search(/[，。；：、！？（）【】《》"'`\s]/u);
  if (stop > 0) url = url.slice(0, stop);
  url = url.replace(TRAILING_PUNCTUATION, '');
  return url;
}

const BARE_DOMAIN_TLDS = [
  'com', 'cn', 'org', 'net', 'edu', 'gov', 'mil', 'io', 'co', 'ai', 'dev',
  'app', 'news', 'info', 'biz', 'me', 'tv', 'xyz', 'uk', 'de', 'fr', 'jp',
  'ru', 'au', 'ca', 'us', 'eu', 'in', 'br', 'it', 'es', 'nl', 'se', 'no',
  'kr', 'tw', 'hk', 'sg', 'ch', 'at', 'be', 'dk', 'fi', 'pl', 'pt', 'gr',
  'tr', 'il', 'ae', 'sa', 'za', 'mx', 'ar', 'cl', 'nz', 'ie', 'cz', 'ro',
  'hu', 'ua', 'by', 'kz', 'th', 'vn', 'my', 'id', 'ph', 'pk', 'bd', 'lk',
  'np', 'live', 'pro', 'shop', 'site', 'store', 'tech', 'world', 'today',
  'online', 'cloud', 'blog', 'wiki', 'one', 'run', 'top', 'moe', 'ink',
];

export function extractUrls(text) {
  const source = String(text || '');
  const matches = source.match(/(?:https?:\/\/|www\.)[^\s`"'<>，。；：、！？）】》]+/gi) || [];
  // Also recognize bare domains such as `bbc.com` in a sentence. Exclude
  // things preceded by a path separator, `@` or another word character so
  // `src/main.rs` and email addresses are not mistaken for websites.
  const domains = `(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:${BARE_DOMAIN_TLDS.join('|')})`;
  const bareDomains = source.match(new RegExp(`(?<![@\\w./-])${domains}(?::\\d+)?(?:\\/[^\\s\`"'<>，。；：、！？）】》]*)?`, 'gi')) || [];
  const seen = new Set();
  const out = [];
  for (const match of [...matches, ...bareDomains]) {
    const url = trimUrl(match);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

export function normalizeUrl(value) {
  let address = String(value || '').trim();
  if (!address) return null;

  // A pasted sentence or an @url mention may contain explanatory text around
  // the actual URL. Prefer the URL portion instead of treating it as a host.
  const embedded = extractUrls(address);
  if (embedded.length) address = embedded[0];
  address = trimUrl(address);
  if (!address) return null;

  const scheme = /^(about|blob|data|file|ftp|https?):/i.test(address) ? address : null;
  const loopback = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(address);
  const bareDomain = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d+)?(?:[/?#].*)?$/i.test(address);
  const candidate = scheme || (loopback ? `http://${address}` : bareDomain ? `https://${address}` : null);
  if (!candidate) return null;
  try {
    new URL(candidate);
    return candidate;
  } catch {
    return null;
  }
}

export function searchUrl(value) {
  const query = String(value || '').trim().replace(/^\?\s*/, '');
  return query ? `https://www.google.com/search?q=${encodeURIComponent(query)}` : null;
}
