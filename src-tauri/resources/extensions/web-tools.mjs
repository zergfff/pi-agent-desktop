/**
 * PI Agent built-in web tools.
 *
 * The desktop host writes this file into the installed pi package's
 * `.pi-agent-extensions` directory (so bare `typebox` resolves against
 * pi's own node_modules) and passes it with `--extension`.
 */
import { Type } from "typebox";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function decodeEntities(text) {
  return String(text || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function stripHtml(text) {
  return decodeEntities(
    String(text || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function decodeBingUrl(raw) {
  const value = decodeEntities(raw);
  try {
    const parsed = new URL(value);
    if (/bing\.com$/i.test(parsed.hostname) || /\.bing\.com$/i.test(parsed.hostname)) {
      const encoded = parsed.searchParams.get("u");
      if (encoded?.startsWith("a1")) {
        return Buffer.from(encoded.slice(2), "base64url").toString("utf8");
      }
    }
  } catch {
    // Not a URL; leave it alone.
  }
  return value;
}

function bingResults(html, limit) {
  const results = [];
  const blocks = [...html.matchAll(/<li class="b_algo"[\s\S]*?<\/li>/gi)].map((match) => match[0]);
  for (const block of blocks) {
    const link = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const url = decodeBingUrl(link[1]);
    if (!/^https?:\/\//i.test(url)) continue;
    const title = stripHtml(link[2]);
    const snippet = stripHtml(block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] || "");
    if (title) results.push({ title, url, snippet });
    if (results.length >= limit) break;
  }
  return results;
}

async function search(query, limit) {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${Math.max(5, limit)}&setlang=zh-Hans`;
  const response = await fetch(url, {
    headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7" },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error(`Bing search HTTP ${response.status}`);
  const html = await response.text();
  const results = bingResults(html, limit);
  if (!results.length) throw new Error("搜索结果为空，可能被搜索服务限流");
  return results;
}

function formatResults(query, results) {
  return `Web search: ${query}\n\n${results
    .map((item, index) => `${index + 1}. ${item.title}\n${item.url}${item.snippet ? `\n${item.snippet}` : ""}`)
    .join("\n\n")}`;
}

export default function webToolsExtension(pi) {
  pi.registerTool({
    name: "web_search",
    label: "Web Search",
    description: "Search the public web and return titles, URLs and snippets. Use this for current facts, news, documentation, prices and anything that needs an external source. Cite the returned URLs.",
    promptSnippet: "Search the public web for current information and return cited URLs",
    promptGuidelines: [
      "Use web_search when the user asks for current information, news, docs, prices or facts that may have changed.",
      "Cite the URLs returned by web_search. Do not invent sources or claim you searched when you did not.",
      "After web_search, use web_fetch when the snippet is not enough to answer accurately.",
    ],
    parameters: Type.Object({
      query: Type.String({ description: "Search query" }),
      max_results: Type.Optional(Type.Number({ description: "Maximum results, 1-10", minimum: 1, maximum: 10 })),
    }),
    async execute(_toolCallId, params) {
      const limit = Math.min(10, Math.max(1, Number(params.max_results) || 6));
      const results = await search(params.query, limit);
      return {
        content: [{ type: "text", text: formatResults(params.query, results) }],
        details: { engine: "bing", query: params.query, results },
      };
    },
  });

  pi.registerTool({
    name: "web_fetch",
    label: "Web Fetch",
    description: "Fetch a public HTTP/HTTPS page and return readable text. Use this to read documentation, articles or search results in detail.",
    promptSnippet: "Fetch a web page and return readable text",
    parameters: Type.Object({
      url: Type.String({ description: "HTTP or HTTPS URL" }),
      max_chars: Type.Optional(Type.Number({ description: "Maximum characters, 1000-30000", minimum: 1000, maximum: 30000 })),
    }),
    async execute(_toolCallId, params) {
      if (!/^https?:\/\//i.test(params.url)) throw new Error("只支持 http/https URL");
      const response = await fetch(params.url, {
        headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7" },
        redirect: "follow",
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error(`页面请求失败：HTTP ${response.status}`);
      const type = response.headers.get("content-type") || "";
      if (!/text|html|json|xml|markdown/i.test(type)) {
        throw new Error(`不支持的内容类型：${type || "unknown"}`);
      }
      const raw = await response.text();
      const limit = Math.min(30000, Math.max(1000, Number(params.max_chars) || 12000));
      let text = /html/i.test(type) ? stripHtml(raw) : raw.trim();
      const truncated = text.length > limit;
      if (truncated) text = `${text.slice(0, limit)}\n\n[内容已截断]`;
      return {
        content: [{ type: "text", text: `${params.url}\n\n${text}` }],
        details: { url: params.url, status: response.status, truncated },
      };
    },
  });
}
