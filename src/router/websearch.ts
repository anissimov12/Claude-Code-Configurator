/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/router/websearch.ts (WebSearch hook) */
import { randomBytes } from "node:crypto";

type AnyObj = Record<string, any>;

/* MARK: config
*/

export const SEARCH_KINDS = ["tavily", "brave", "serper", "exa", "searxng"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export const SEARCH_KIND_INFO: Record<SearchKind, { baseUrl: string; needsKey: boolean; label: string }> = {
  tavily: { baseUrl: "https://api.tavily.com", needsKey: true, label: "Tavily" },
  brave: { baseUrl: "https://api.search.brave.com/res/v1", needsKey: true, label: "Brave Search" },
  serper: { baseUrl: "https://google.serper.dev", needsKey: true, label: "Serper (Google)" },
  exa: { baseUrl: "https://api.exa.ai", needsKey: true, label: "Exa" },
  searxng: { baseUrl: "http://localhost:8080", needsKey: false, label: "SearXNG (self-hosted)" },
};

export interface SearchProvider {
  id: string; // referenced by WebSearchConfig.active
  name: string;
  kind: SearchKind;
  baseUrl: string; // API root; "" = the default of the kind
  apiKey: string;
  maxResults: string; // "" = 8
}

export interface WebSearchConfig {
  /** answer Claude Code's web_search server-tool calls through `active` instead of forwarding them */
  enabled: boolean;
  /** id of the bound search provider */
  active: string;
  providers: SearchProvider[];
}

const str = (x: unknown) => (typeof x === "string" ? x : x == null ? "" : String(x));
const rand = (n = 12) => randomBytes(n).toString("hex");

export function parseWebSearch(x: unknown): WebSearchConfig {
  const raw: AnyObj = x && typeof x === "object" ? (x as AnyObj) : {};
  const providers: SearchProvider[] = (Array.isArray(raw.providers) ? raw.providers : [])
    .filter((p: any) => p && typeof p.id === "string" && p.id)
    .map((p: any) => ({
      id: p.id,
      name: str(p.name) || p.id,
      kind: (SEARCH_KINDS as readonly string[]).includes(p.kind) ? (p.kind as SearchKind) : "tavily",
      baseUrl: str(p.baseUrl),
      apiKey: str(p.apiKey),
      maxResults: /^\d+$/.test(str(p.maxResults)) ? str(p.maxResults) : "",
    }));
  return {
    enabled: raw.enabled === true,
    active: providers.some((p) => p.id === raw.active) ? raw.active : (providers[0]?.id ?? ""),
    providers,
  };
}

/** the bound provider, or the first one if the binding went stale */
export const pickSearchProvider = (ws: WebSearchConfig): SearchProvider | undefined =>
  ws.providers.find((p) => p.id === ws.active) ?? ws.providers[0];

/* MARK: search
*/

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  age: string | null;
}

const clean = (s: unknown) =>
  str(s)
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x?27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return "";
  }
};
const normDomain = (d: string) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
const inDomain = (host: string, d: string) => !!d && (host === d || host.endsWith(`.${d}`));

export interface SearchOpts {
  signal?: AbortSignal;
  allowed?: string[];
  blocked?: string[];
  count?: number;
}

const baseOf = (p: SearchProvider) =>
  (p.baseUrl.trim() || SEARCH_KIND_INFO[p.kind].baseUrl).replace(/\/+$/, "");

async function call(p: SearchProvider, url: string, init: RequestInit, signal?: AbortSignal): Promise<any> {
  const deadline = AbortSignal.timeout(15_000);
  const r = await fetch(url, { ...init, signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
  if (!r.ok) {
    const t = (await r.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
    throw new Error(`${p.name}: HTTP ${r.status}${t ? ` ${t}` : ""}`);
  }
  try {
    return await r.json();
  } catch {
    throw new Error(`${p.name}: response is not JSON (wrong Base URL?)`);
  }
}

export async function runSearch(p: SearchProvider, query: string, o: SearchOpts = {}): Promise<SearchHit[]> {
  const base = baseOf(p);
  const n = Math.min(20, Math.max(1, o.count ?? (Number(p.maxResults) || 8)));
  const allowed = (o.allowed ?? []).map(normDomain).filter(Boolean);
  const blocked = (o.blocked ?? []).map(normDomain).filter(Boolean);
  const json = { "content-type": "application/json" };
  let hits: SearchHit[] = [];

  if (p.kind === "tavily") {
    const j = await call(p, `${base}/search`, {
      method: "POST",
      headers: { ...json, authorization: `Bearer ${p.apiKey}` },
      body: JSON.stringify({
        query,
        max_results: n,
        search_depth: "basic",
        ...(allowed.length ? { include_domains: allowed } : {}),
        ...(blocked.length ? { exclude_domains: blocked } : {}),
      }),
    }, o.signal);
    hits = (j.results ?? []).map((x: AnyObj) => ({
      title: clean(x.title), url: str(x.url), snippet: clean(x.content), age: x.published_date ? str(x.published_date) : null,
    }));
  } else if (p.kind === "brave") {
    const j = await call(p, `${base}/web/search?q=${encodeURIComponent(query)}&count=${n}`, {
      headers: { accept: "application/json", "x-subscription-token": p.apiKey },
    }, o.signal);
    hits = (j.web?.results ?? []).map((x: AnyObj) => ({
      title: clean(x.title), url: str(x.url), snippet: clean(x.description), age: x.age ? str(x.age) : null,
    }));
  } else if (p.kind === "serper") {
    const j = await call(p, `${base}/search`, {
      method: "POST",
      headers: { ...json, "x-api-key": p.apiKey },
      body: JSON.stringify({ q: query, num: n }),
    }, o.signal);
    hits = (j.organic ?? []).map((x: AnyObj) => ({
      title: clean(x.title), url: str(x.link), snippet: clean(x.snippet), age: x.date ? str(x.date) : null,
    }));
  } else if (p.kind === "exa") {
    const j = await call(p, `${base}/search`, {
      method: "POST",
      headers: { ...json, "x-api-key": p.apiKey },
      body: JSON.stringify({
        query,
        numResults: n,
        contents: { text: { maxCharacters: 600 } },
        ...(allowed.length ? { includeDomains: allowed } : {}),
        ...(blocked.length ? { excludeDomains: blocked } : {}),
      }),
    }, o.signal);
    hits = (j.results ?? []).map((x: AnyObj) => ({
      title: clean(x.title), url: str(x.url), snippet: clean(x.text ?? x.summary), age: x.publishedDate ? str(x.publishedDate) : null,
    }));
  } else {
    // searxng: the instance must allow `format=json` (settings.yml -> search.formats)
    const j = await call(p, `${base}/search?q=${encodeURIComponent(query)}&format=json`, {
      headers: { accept: "application/json", ...(p.apiKey ? { authorization: `Bearer ${p.apiKey}` } : {}) },
    }, o.signal);
    hits = (j.results ?? []).map((x: AnyObj) => ({
      title: clean(x.title), url: str(x.url), snippet: clean(x.content), age: x.publishedDate ? str(x.publishedDate) : null,
    }));
  }

  // domain filters are applied again locally: not every provider supports them
  return hits
    .filter((h) => h.url && /^https?:\/\//i.test(h.url))
    .filter((h) => {
      const host = hostOf(h.url);
      if (allowed.length && !allowed.some((d) => inDomain(host, d))) return false;
      return !blocked.some((d) => inDomain(host, d));
    })
    .slice(0, n);
}

/* MARK: detect the nested call
*/

const isSearchTool = (t: any) =>
  /^web_search/i.test(str(t?.type)) || (str(t?.name) === "web_search" && !t?.input_schema);

/** the request carries only Anthropic server-side web_search tool(s): Claude Code's nested search call */
export function isWebSearchRequest(body: AnyObj): boolean {
  const tools: any[] = Array.isArray(body?.tools) ? body.tools : [];
  return tools.length > 0 && tools.every(isSearchTool);
}

function lastUserText(body: AnyObj): string {
  const msgs: AnyObj[] = Array.isArray(body?.messages) ? body.messages : [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]!;
    if (m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    if (Array.isArray(m.content))
      return m.content.filter((b: AnyObj) => b?.type === "text").map((b: AnyObj) => str(b.text)).join("\n");
  }
  return "";
}

/** Claude Code sends "Perform a web search for the query: <q>"; anything else is used as is */
export function extractQuery(body: AnyObj): string {
  const t = lastUserText(body).trim();
  const m = t.match(/query:\s*([\s\S]+)$/i);
  return (m ? m[1]! : t).trim();
}

/* MARK: Anthropic reply
*/

const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache",
  connection: "keep-alive",
};

function renderText(query: string, hits: SearchHit[], failure: string): string {
  if (failure) return `Web search for "${query}" failed: ${failure}`;
  if (!hits.length) return `No web results found for "${query}".`;
  const rows = hits.map((h, i) => {
    const age = h.age ? ` (${h.age})` : "";
    return `${i + 1}. ${h.title || h.url}${age}\n   ${h.url}${h.snippet ? `\n   ${h.snippet}` : ""}`;
  });
  return `Web search results for "${query}":\n\n${rows.join("\n\n")}`;
}

export async function handleWebSearch(
  body: AnyObj,
  incoming: string,
  ws: WebSearchConfig,
  signal: AbortSignal | undefined,
  log: (line: string) => void,
): Promise<Response> {
  const tool = (body.tools as AnyObj[]).find(isSearchTool) ?? {};
  const query = extractQuery(body);
  const provider = pickSearchProvider(ws);
  const t0 = Date.now();

  let hits: SearchHit[] = [];
  let failure = "";
  if (!query) failure = "empty query";
  else if (!provider) failure = "no search provider configured (Router -> WebSearch Hook)";
  else if (SEARCH_KIND_INFO[provider.kind].needsKey && !provider.apiKey)
    failure = `search provider "${provider.name}" has no API key`;
  else
    try {
      hits = await runSearch(provider, query, {
        signal,
        allowed: Array.isArray(tool.allowed_domains) ? tool.allowed_domains.map(str) : [],
        blocked: Array.isArray(tool.blocked_domains) ? tool.blocked_domains.map(str) : [],
      });
    } catch (e) {
      failure = (e as Error).message;
    }
  log(`${incoming || "(none)"} WEBSEARCH ${provider ? provider.id : "-"} "${query.slice(0, 80)}" -> ${failure ? `✗ ${failure}` : `${hits.length} results`} in ${Date.now() - t0}ms`);

  const toolId = `srvtoolu_${rand()}`;
  const text = renderText(query, hits, failure);
  const resultBlock: AnyObj = {
    type: "web_search_tool_result",
    tool_use_id: toolId,
    content: failure
      ? { type: "web_search_tool_result_error", error_code: "unavailable" }
      : hits.map((h) => ({
          type: "web_search_result",
          url: h.url,
          title: h.title || h.url,
          encrypted_content: "",
          page_age: h.age,
        })),
  };
  const useBlock = { type: "server_tool_use", id: toolId, name: "web_search", input: { query } };
  const textBlock = { type: "text", text };
  const usage = {
    input_tokens: Math.ceil(JSON.stringify(body.messages ?? []).length / 4),
    output_tokens: Math.ceil(text.length / 4),
    server_tool_use: { web_search_requests: 1 },
  };
  const msgId = `msg_${rand()}`;

  if (!body.stream)
    return Response.json({
      id: msgId,
      type: "message",
      role: "assistant",
      model: incoming,
      content: [useBlock, resultBlock, textBlock],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage,
    });

  let out = "";
  const ev = (e: string, d: AnyObj) => (out += `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`);
  ev("message_start", {
    type: "message_start",
    message: {
      id: msgId, type: "message", role: "assistant", model: incoming, content: [],
      stop_reason: null, stop_sequence: null, usage: { input_tokens: usage.input_tokens, output_tokens: 1 },
    },
  });
  ev("content_block_start", { type: "content_block_start", index: 0, content_block: { ...useBlock, input: {} } });
  ev("content_block_delta", {
    type: "content_block_delta", index: 0,
    delta: { type: "input_json_delta", partial_json: JSON.stringify({ query }) },
  });
  ev("content_block_stop", { type: "content_block_stop", index: 0 });
  ev("content_block_start", { type: "content_block_start", index: 1, content_block: resultBlock });
  ev("content_block_stop", { type: "content_block_stop", index: 1 });
  ev("content_block_start", { type: "content_block_start", index: 2, content_block: { type: "text", text: "" } });
  ev("content_block_delta", { type: "content_block_delta", index: 2, delta: { type: "text_delta", text } });
  ev("content_block_stop", { type: "content_block_stop", index: 2 });
  ev("message_delta", {
    type: "message_delta",
    delta: { stop_reason: "end_turn", stop_sequence: null },
    usage: { input_tokens: usage.input_tokens, output_tokens: usage.output_tokens, server_tool_use: usage.server_tool_use },
  });
  ev("message_stop", { type: "message_stop" });
  return new Response(out, { headers: SSE_HEADERS });
}