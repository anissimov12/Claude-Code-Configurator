/* src/router/index.ts (Main Router Script) */
import { homedir } from "node:os";
import { join } from "node:path";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  handleWebSearch,
  isWebSearchRequest,
  parseWebSearch,
  type WebSearchConfig,
} from "./websearch";

export * from "./websearch";

type AnyObj = Record<string, any>;

/* MARK: router config
*/

export const ROUTER_DIR = join(homedir(), ".claude-config");
const CFG_FILE = join(ROUTER_DIR, "router.json");
const LOG_FILE = join(ROUTER_DIR, "router.log");
/** every system prompt Claude Code sends, in full (see logSystemPrompt) */
export const SYSTEM_LOG_FILE = join(ROUTER_DIR, "system-prompts.log");
/** every tool Claude Code ever announced (name -> sizes); feeds the "Claude Tools Enable" screen */
export const TOOLS_FILE = join(ROUTER_DIR, "tools-catalog.json");
const PID_FILE = join(ROUTER_DIR, "router.pid");
const ACTIVE_FILE = join(ROUTER_DIR, "router.active"); // id of the provider the last chosen model belongs to
const VBS_FILE = join(ROUTER_DIR, "router-launcher.vbs");
const APP_ID = "claude-config-router";
export const DEFAULT_PORT = 3456;

export type ImportResult =
  | { ok: true; count: number }
  | { ok: false; reason: "missing" | "empty" | "no-tools" | "unreadable"; detail?: string };

/** the window Claude Code assumes for every model name it does not know */
export const NATIVE_WINDOW = 200_000;
/** the window Claude Code assumes for a model name ending in [1m] */
export const NATIVE_WINDOW_1M = 1_000_000;

/**
 * The window Claude Code believes the requested model has. With [1m] it assumes 1M. The suffix
 * may arrive in the model name or be stripped client-side and replaced by the context-1m beta
 * header, so both are checked.
 */
const nativeFor = (incoming: string, req: Request) =>
  /\[1m\]\s*$/i.test(incoming) || /context-1m/i.test(req.headers.get("anthropic-beta") ?? "")
    ? NATIVE_WINDOW_1M
    : NATIVE_WINDOW;

export const ALIAS_KEYS = ["sonnet", "opus", "fable", "haiku"] as const;
export type AliasKey = (typeof ALIAS_KEYS)[number];

export interface RouterModels {
  model: string; // primary (fallback) model
  sonnet: string;
  opus: string;
  fable: string;
  haiku: string;
}

export interface RouterProvider {
  id: string; // used in "id,model"
  name: string;
  baseUrl: string; // OpenAI-compatible, up to /v1
  apiKey: string;
  maxTokens: string; // optional cap for max_tokens ("" = no cap)
  models: RouterModels;
  /** manual context window per model name, in tokens (empty = ask the provider) */
  contexts: Record<string, string>;
}

export interface RouterConfig {
  enabled: boolean;
  port: number;
  token: string; // what Claude Code sends as ANTHROPIC_AUTH_TOKEN
  active: string; // fallback provider id (the real active one follows the chosen model)
  /** report token usage relative to the model's real context window */
  scaleUsage: boolean;
  /** hard cap on the context window of every model, in tokens (0 = no cap) */
  maxContext: number;
  /** keep an apiKeyHelper in settings.json so Claude Code does not nag "Not logged in" */
  hideLogin: boolean;
  /** (Beta) add [1m] to bound models in /model: Claude Code then shows the real window */
  suffix1m: boolean;
  /** write the full system prompt of every Claude Code request to system-prompts.log */
  logSystemPrompts: boolean;
  /** tools that are NOT forwarded to the model (Claude Code never sees them as unavailable, the model just cannot call them) */
  disabledTools: string[];
  /** WebSearch hook: Claude Code's web_search server-tool calls are answered via a search provider */
  webSearch: WebSearchConfig;
  providers: RouterProvider[];
  /** settings.json env values that were replaced while the router is on */
  backup?: Record<string, string>;
}

const str = (x: unknown) => (typeof x === "string" ? x : x == null ? "" : String(x));
const rand = (n = 12) => randomBytes(n).toString("hex");

export const routerUrl = (c: Pick<RouterConfig, "port">) => `http://127.0.0.1:${c.port}`;

function parseContexts(x: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (x && typeof x === "object")
    for (const [k, v] of Object.entries(x as AnyObj)) {
      const n = Number(v);
      if (k && Number.isFinite(n) && n > 0) out[k] = String(Math.floor(n));
    }
  return out;
}

function parseNames(x: unknown): string[] {
  const out: string[] = [];
  if (Array.isArray(x))
    for (const v of x) {
      const n = str(v).trim();
      if (n && !out.includes(n)) out.push(n);
    }
  return out;
}

export function loadRouter(): RouterConfig {
  let raw: AnyObj = {};
  try {
    if (existsSync(CFG_FILE)) raw = JSON.parse(readFileSync(CFG_FILE, "utf8").trim() || "{}");
  } catch {
    raw = {};
  }
  const providers: RouterProvider[] = (Array.isArray(raw.providers) ? raw.providers : [])
    .filter((p: any) => p && typeof p.id === "string" && p.id)
    .map((p: any) => ({
      id: p.id,
      name: str(p.name) || p.id,
      baseUrl: str(p.baseUrl),
      apiKey: str(p.apiKey),
      maxTokens: str(p.maxTokens),
      models: {
        model: str(p.models?.model),
        sonnet: str(p.models?.sonnet),
        opus: str(p.models?.opus),
        fable: str(p.models?.fable),
        haiku: str(p.models?.haiku),
      },
      contexts: parseContexts(p.contexts),
    }));
  const port = Number(raw.port);
  return {
    enabled: raw.enabled === true,
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_PORT,
    token: str(raw.token) || `sk-router-${rand(16)}`,
    active: providers.some((p) => p.id === raw.active) ? raw.active : (providers[0]?.id ?? ""),
    scaleUsage: raw.scaleUsage !== false,
    maxContext: Number(raw.maxContext) >= 1024 ? Math.floor(Number(raw.maxContext)) : 0,
    hideLogin: raw.hideLogin === true,
    suffix1m: raw.suffix1m === true,
    logSystemPrompts: raw.logSystemPrompts === true, // on by default
    disabledTools: parseNames(raw.disabledTools).filter((n) => !isServerSearchTool(n)),
    webSearch: parseWebSearch(raw.webSearch),
    providers,
    backup: raw.backup && typeof raw.backup === "object" ? raw.backup : undefined,
  };
}

export function saveRouter(cfg: RouterConfig) {
  mkdirSync(ROUTER_DIR, { recursive: true });
  if (existsSync(CFG_FILE)) copyFileSync(CFG_FILE, CFG_FILE + ".bak");
  const tmp = CFG_FILE + ".tmp";
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 }); // holds API keys
  renameSync(tmp, CFG_FILE);
}

export function makeId(name: string, taken: string[]): string {
  const base =
    name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "provider";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/* MARK: log
*/

function log(line: string) {
  try {
    mkdirSync(ROUTER_DIR, { recursive: true });
    if (existsSync(LOG_FILE) && statSync(LOG_FILE).size > 1_000_000)
      renameSync(LOG_FILE, LOG_FILE + ".old");
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
  } catch {}
}

/**
 * Appends the complete system prompt and the tool definitions (body.tools) of one Claude Code
 * request to system-prompts.log.
 * Every call is written (Claude Code repeats the same prompt on each turn), the header carries
 * a short sha1 and the length so identical prompts are easy to spot. Rotates at ~20 MB.
 */
function logSystemPrompt(body: AnyObj, kind: string, tag: string) {
  try {
    const sys = body?.system;
    const blocks: string[] = Array.isArray(sys)
      ? sys.map((b) => (b?.type === "text" ? str(b.text) : "")).filter(Boolean)
      : typeof sys === "string" && sys
        ? [sys]
        : [];
    const full = blocks.join("\n\n");
    const tools: AnyObj[] = Array.isArray(body?.tools) ? body.tools : [];
    const sha = createHash("sha1").update(full).digest("hex").slice(0, 8);
    const bar = "=".repeat(100);

    let out = `${bar}\n${new Date().toISOString()} ${kind} ${tag} | chars=${full.length} | blocks=${blocks.length} | tools=${tools.length} | sha1=${sha}\n${bar}\n`;
    if (!blocks.length) out += "(no system prompt)\n";
    else if (blocks.length === 1) out += `${blocks[0]}\n`;
    else blocks.forEach((b, i) => (out += `--- system block ${i + 1}/${blocks.length} (${b.length} chars) ---\n${b}\n\n`));
    if (tools.length) {
      const names = tools.map((t) => str(t?.name ?? t?.type) || "?").join(", ");
      out += `\n--- tools (${tools.length}): ${names} ---\n`;
      for (const t of tools) {
        let json: string;
        try {
          json = JSON.stringify(t, null, 2);
        } catch {
          json = "(unserializable tool)";
        }
        out += `\n### tool: ${str(t?.name ?? t?.type) || "?"}\n${json}\n`;
      }
    } else out += "\n--- tools: none ---\n";
    out += "\n";

    mkdirSync(ROUTER_DIR, { recursive: true });
    if (existsSync(SYSTEM_LOG_FILE) && statSync(SYSTEM_LOG_FILE).size > 20_000_000)
      renameSync(SYSTEM_LOG_FILE, SYSTEM_LOG_FILE + ".old");
    appendFileSync(SYSTEM_LOG_FILE, out);
  } catch {}
}

export function readLog(n: number): string[] {
  try {
    return readFileSync(LOG_FILE, "utf8").split(/\r?\n/).filter(Boolean).slice(-Math.max(1, n));
  } catch {
    return [];
  }
}

/* MARK: tools (parser, catalog, filter)
*/

export interface ToolInfo {
  name: string;
  descChars: number;
  schemaChars: number;
}
export type ToolCatalog = Record<string, { descChars: number; schemaChars: number }>;
export interface ToolEntry {
  name: string;
  group: string;
  hint: string;
  /** rough size of the definition (description + schema, chars / 4); 0 = not seen yet */
  tokens: number;
}

/** what Claude Code 2.1.x announces; shown in the UI even before the first request */
export const KNOWN_TOOLS: Record<string, { group: string; hint: string }> = {
  Bash: { group: "Core", hint: "run shell commands" },
  Read: { group: "Core", hint: "read files, images, PDFs" },
  Edit: { group: "Core", hint: "exact string replacement in a file" },
  Write: { group: "Core", hint: "create or overwrite a file" },
  Glob: { group: "Core", hint: "find files by pattern" },
  Grep: { group: "Core", hint: "search file contents (ripgrep)" },
  WebFetch: { group: "Web", hint: "fetch a URL and answer a prompt about it" },
  WebSearch: { group: "Web", hint: "web search (Anthropic-side tool)" },
  EnterPlanMode: { group: "Planning", hint: "switch to plan mode" },
  ExitPlanMode: { group: "Planning", hint: "submit the plan for approval" },
  AskUserQuestion: { group: "Planning", hint: "ask the user to pick an option" },
  TaskCreate: { group: "Tasks", hint: "task list: create" },
  TaskGet: { group: "Tasks", hint: "task list: read one" },
  TaskList: { group: "Tasks", hint: "task list: list all" },
  TaskUpdate: { group: "Tasks", hint: "task list: update or delete" },
  TaskStop: { group: "Tasks", hint: "stop a background task" },
  TaskOutput: { group: "Tasks", hint: "deprecated: read background output" },
  Agent: { group: "Agents", hint: "launch a subagent" },
  SendMessage: { group: "Agents", hint: "message another agent (teams)" },
  Skill: { group: "Agents", hint: "invoke a skill" },
  Workflow: { group: "Agents", hint: "multi-agent workflow scripts" },
  CronCreate: { group: "Schedule", hint: "schedule a prompt" },
  CronDelete: { group: "Schedule", hint: "cancel a scheduled prompt" },
  CronList: { group: "Schedule", hint: "list scheduled prompts" },
  ScheduleWakeup: { group: "Schedule", hint: "/loop self-pacing" },
  EnterWorktree: { group: "Git", hint: "work in a git worktree" },
  ExitWorktree: { group: "Git", hint: "leave the worktree" },
  NotebookEdit: { group: "Other", hint: "edit Jupyter cells" },
  ReportFindings: { group: "Other", hint: "code-review reports" },
};

export const LEAN_DISABLED = [
  "Workflow",           // very hight by tokens tool
  "ScheduleWakeup",     // doens't nedeed
  "CronCreate",         // is rarely used
  "CronDelete",         // is rarely used
  "CronList",           // is rarely used
  "EnterWorktree",      // is rarely used
  "ExitWorktree",       // is rarely used
  "ReportFindings",     // in Custom API useless
  "SendMessage",        // is rarely used
  "TaskOutput",         // is rarely used
  "NotebookEdit",       // is rarely used
  // "EnterPlanMode",   // needed for Agent
  // "ExitPlanMode",    // this too
  "AskUserQuestion",    // it’s a questionable tool, if you use Planning, enable it.
  // "WebSearch",       // Add WebSearch Hook, without /mcp, for token economy
];

const toolName = (t: any) => str(t?.name ?? t?.type).trim();

/**
 * Anthropic server-side search tool (`web_search_20250305`, name "web_search") of Claude Code's
 * nested WebSearch call. It is not a tool the model can be given or denied, so it never belongs
 * in the catalog or the "Claude Tools Enable" list (the real tool there is "WebSearch").
 */
const isServerSearchTool = (name: string, t?: any) =>
  name === "web_search" || /^web_search/i.test(str(t?.type));

/** one tool definition of an Anthropic request -> name + sizes */
export function parseTool(t: any): ToolInfo | null {
  const name = toolName(t);
  if (!name || isServerSearchTool(name, t)) return null;
  let schemaChars = 0;
  try {
    schemaChars = JSON.stringify(t?.input_schema ?? {}).length;
  } catch {}
  return { name, descChars: str(t?.description).length, schemaChars };
}

/** body.tools of a /v1/messages request -> unique tool infos */
export function parseTools(tools: unknown): ToolInfo[] {
  const out = new Map<string, ToolInfo>();
  if (Array.isArray(tools))
    for (const t of tools) {
      const info = parseTool(t);
      if (info) out.set(info.name, info);
    }
  return [...out.values()];
}

/** index of the "}" that closes the object opened at s[from], string/escape aware; -1 if cut off */
function jsonEnd(s: string, from: number): number {
  let depth = 0;
  let inStr = false;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

export function parseToolsFromLog(text: string): ToolInfo[] {
  const out = new Map<string, ToolInfo>();
  if (!text) return [];
  const re = /^### tool: (.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const from = m.index + m[0].length;
    const start = text.indexOf("{", from);
    if (start < 0) break;
    if (text.slice(from, start).trim()) continue; // not followed by JSON
    const end = jsonEnd(text, start);
    if (end < 0) break; // cut off at the end of the file
    try {
      const info = parseTool(JSON.parse(text.slice(start, end + 1)));
      if (info) out.set(info.name, info);
    } catch {}
    re.lastIndex = Math.max(end, from);
  }
  return [...out.values()];
}

export function loadToolsCatalog(): ToolCatalog {
  const out: ToolCatalog = {};
  try {
    const src = JSON.parse(readFileSync(TOOLS_FILE, "utf8"))?.tools;
    if (src && typeof src === "object")
      for (const [k, v] of Object.entries<any>(src))
        if (k) out[k] = { descChars: Number(v?.descChars) || 0, schemaChars: Number(v?.schemaChars) || 0 };
  } catch {}
  return out;
}

let toolsMem: ToolCatalog | null = null;

/** merges tools seen in a request into tools-catalog.json; writes only when something changed */
export function recordTools(list: ToolInfo[], fresh = false): number {
  if (!list.length) return 0;
  if (fresh || !toolsMem) toolsMem = loadToolsCatalog();
  let changed = 0;
  for (const t of list) {
    const cur = toolsMem[t.name];
    if (!cur || cur.descChars !== t.descChars || cur.schemaChars !== t.schemaChars) {
      toolsMem[t.name] = { descChars: t.descChars, schemaChars: t.schemaChars };
      changed++;
    }
  }
  if (changed)
    try {
      mkdirSync(ROUTER_DIR, { recursive: true });
      const tmp = TOOLS_FILE + ".tmp";
      writeFileSync(tmp, JSON.stringify({ updated: new Date().toISOString(), tools: toolsMem }, null, 2) + "\n");
      renameSync(tmp, TOOLS_FILE);
    } catch {}
  return changed;
}



/** seeds the catalog from system-prompts.log; never throws */
export function importToolsFromLog(): ImportResult {
  let text: string;
  try {
    if (!existsSync(SYSTEM_LOG_FILE)) return { ok: false, reason: "missing" };
    const st = statSync(SYSTEM_LOG_FILE);
    if (!st.isFile()) return { ok: false, reason: "unreadable", detail: "not a regular file" };
    if (st.size === 0) return { ok: false, reason: "empty" };
    // read only the tail: the log can reach ~20 MB
    const buf = readFileSync(SYSTEM_LOG_FILE);
    text = buf.subarray(Math.max(0, buf.length - 4_000_000)).toString("utf8");
  } catch (e) {
    return { ok: false, reason: "unreadable", detail: (e as Error).message };
  }
  if (!text.trim()) return { ok: false, reason: "empty" };

  let list: ToolInfo[];
  try {
    list = parseToolsFromLog(text); // corrupted/cut-off JSON is skipped inside, this is a second safety net
  } catch (e) {
    return { ok: false, reason: "unreadable", detail: (e as Error).message };
  }
  if (!list.length) return { ok: false, reason: "no-tools" };

  try {
    recordTools(list, true);
  } catch (e) {
    return { ok: false, reason: "unreadable", detail: (e as Error).message };
  }
  return { ok: true, count: list.length };
}

/** built-in list + everything seen + everything disabled (so a stale name can still be re-enabled) */
export function toolEntries(cat: ToolCatalog, disabled: string[]): ToolEntry[] {
  const order = Object.keys(KNOWN_TOOLS);
  const rank = (n: string) => {
    const i = order.indexOf(n);
    return i < 0 ? order.length : i;
  };
  // also drops an entry that an older version already wrote to tools-catalog.json / router.json
  const names = new Set([...order, ...Object.keys(cat), ...disabled]);
  return [...names]
    .filter((name) => !isServerSearchTool(name))
    .map((name): ToolEntry => {
      const k = KNOWN_TOOLS[name];
      const c = cat[name];
      return {
        name,
        group: k?.group ?? (name.startsWith("mcp__") ? "MCP" : "Other"),
        hint: k?.hint ?? "",
        tokens: c ? Math.ceil((c.descChars + c.schemaChars) / 4) : 0,
      };
    })
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

/** drops disabled tools from a request (and a tool_choice that points at one) */
export function applyToolFilter(
  body: AnyObj,
  disabled: string[],
): { body: AnyObj; total: number; kept: number } {
  const tools: AnyObj[] = Array.isArray(body?.tools) ? body.tools : [];
  const same = { body, total: tools.length, kept: tools.length };
  if (!tools.length || !disabled.length) return same;
  const off = new Set(disabled);
  const keep = tools.filter((t) => !off.has(toolName(t)));
  if (keep.length === tools.length) return same;
  const next: AnyObj = { ...body, tools: keep };
  if (!keep.length) {
    delete next.tools;
    delete next.tool_choice;
  } else if (next.tool_choice?.type === "tool" && off.has(str(next.tool_choice.name))) delete next.tool_choice;
  return { body: next, total: tools.length, kept: keep.length };
}

/* MARK: active provider (follows the model that was chosen)
*/

let lastProvider = "";

function setLastProvider(id: string) {
  if (id === lastProvider) return;
  lastProvider = id;
  try {
    mkdirSync(ROUTER_DIR, { recursive: true });
    writeFileSync(ACTIVE_FILE, id);
  } catch {}
}

/** id of the provider the most recently chosen model belongs to ("" = nothing chosen yet) */
export function readActiveId(): string {
  try {
    return readFileSync(ACTIVE_FILE, "utf8").trim();
  } catch {
    return "";
  }
}

/* MARK: model resolution
*/

const modelNames = (p: RouterProvider) =>
  [p.models.model, ...ALIAS_KEYS.map((k) => p.models[k])].filter(Boolean);

export function resolveModel(
  cfg: RouterConfig,
  incoming: string,
  prefer = "",
): { provider: RouterProvider; model: string; explicit: boolean } | null {
  const raw = incoming.trim().replace(/\[1m\]$/i, "");
  const firstModel = (p: RouterProvider) => modelNames(p)[0] ?? "";

  // explicit: "provider-id,model" - the model is bound to its provider
  const comma = raw.indexOf(",");
  if (comma > 0) {
    const pid = raw.slice(0, comma).trim().toLowerCase();
    const p = cfg.providers.find((x) => x.id.toLowerCase() === pid || x.name.toLowerCase() === pid);
    if (p)
      return { provider: p, model: raw.slice(comma + 1).trim() || firstModel(p), explicit: true };
  }

  // no explicit binding: the provider of the last chosen model, else the configured fallback
  const fallback =
    cfg.providers.find((x) => x.id === prefer) ??
    cfg.providers.find((x) => x.id === cfg.active) ??
    cfg.providers[0];
  if (!fallback) return null;

  const lower = raw.toLowerCase();
  const isClaude = lower.startsWith("claude") || ALIAS_KEYS.some((k) => lower === k);
  // a non-Claude name is a deliberate choice of the user - pass it through,
  // to the provider that has this very model configured
  if (!isClaude && raw) {
    const owners = cfg.providers.filter((x) => modelNames(x).includes(raw));
    const p = owners.find((x) => x.id === fallback.id) ?? owners[0] ?? fallback;
    return { provider: p, model: raw, explicit: owners.length > 0 };
  }

  // Claude names (background haiku calls etc.) follow the provider of the current model
  const fam = ALIAS_KEYS.find((k) => lower.includes(k));
  return {
    provider: fallback,
    model: (fam && fallback.models[fam]) || firstModel(fallback) || raw,
    explicit: false,
  };
}

/* MARK: context window
*/

const CTX_FIELDS = [
  "context_length",
  "context_window",
  "max_context_length",
  "loaded_context_length",
  "max_model_len",
  "max_input_tokens",
  "input_token_limit",
  "inputTokenLimit",
  "n_ctx",
  "context_size",
];

function pickNumber(o: any, depth = 0): number {
  if (!o || typeof o !== "object" || depth > 3) return 0;
  for (const k of CTX_FIELDS) {
    const n = Number(o[k]);
    if (Number.isFinite(n) && n >= 1024) return Math.floor(n);
  }
  for (const v of Object.values(o))
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const n = pickNumber(v, depth + 1);
      if (n) return n;
    }
  return 0;
}

const isLocalUrl = (u: string) => /^https?:\/\/(localhost|127\.|\[::1\])/i.test(u);

/** Asks the provider for the model's context window. 0 = it does not say. */
export async function fetchContextWindow(p: RouterProvider, model: string): Promise<number> {
  const base = p.baseUrl.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");
  if (!base || !model) return 0;
  const headers: Record<string, string> = {};
  if (p.apiKey) headers.authorization = `Bearer ${p.apiKey}`;
  const deadline = AbortSignal.timeout(6000); // one budget for all probes, not 4 s each

  const get = async (url: string): Promise<any> => {
    try {
      const r = await fetch(url, { headers, signal: deadline });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  };

  // 1. the model list (OpenRouter, Together, Groq, Mistral, vLLM, ... put the limit there)
  const list: any = await get(`${base}/models`);
  const items: any[] = Array.isArray(list?.data)
    ? list.data
    : Array.isArray(list?.models)
      ? list.models
      : Array.isArray(list)
        ? list
        : [];
  const hit = items.find((m) =>
    [m?.id, m?.name, m?.model].some((x) => x === model || x === `models/${model}`),
  );
  let n = pickNumber(hit);
  if (n) return n;

  // 2. a single model record
  n = pickNumber(await get(`${base}/models/${encodeURI(model)}`));
  if (n) return n;

  // 3. local servers with their own APIs
  if (isLocalUrl(base)) {
    let origin = "";
    try {
      origin = new URL(base).origin;
    } catch {}
    if (origin) {
      n = pickNumber(await get(`${origin}/api/v0/models/${encodeURI(model)}`)); // LM Studio
      if (n) return n;
      try {
        const r = await fetch(`${origin}/api/show`, { // Ollama
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ model }),
          signal: deadline,
        });
        if (r.ok) {
          const j: any = await r.json();
          for (const [k, v] of Object.entries(j?.model_info ?? {}))
            if (/\.context_length$/.test(k) && Number(v) >= 1024) return Number(v);
        }
      } catch {}
    }
  }
  return 0;
}

const ctxCache = new Map<string, { n: number; at: number }>();

const ctxKey = (m: string) => m.trim().replace(/\[1m\]$/i, "").toLowerCase();

/**
 * Manual context window for a model. Looked up by exact name, then case-insensitively
 * (Claude Code may change case / add a [1m] suffix). A model that has no row of its own
 * (alias, primary, background haiku call) inherits the provider's manual value when all of
 * the provider's manual values agree - otherwise it would silently fall back to whatever
 * the provider API reports (e.g. 64000) while every listed model says 1000000.
 */
function manualContext(p: RouterProvider, model: string): number {
  const exact = Number(p.contexts[model]);
  if (exact > 0) return exact;
  const want = ctxKey(model);
  for (const [k, v] of Object.entries(p.contexts))
    if (ctxKey(k) === want && Number(v) > 0) return Number(v);
  const vals = [...new Set(Object.values(p.contexts).map(Number).filter((n) => n > 0))];
  return vals.length === 1 ? vals[0]! : 0;
}

/** manual value, else what the provider reported (cached), without any network */
function knownContext(p: RouterProvider, model: string): number {
  const manual = manualContext(p, model);
  if (manual > 0) return manual;
  return ctxCache.get(`${p.id},${model}`)?.n ?? 0;
}

async function contextFor(p: RouterProvider, model: string): Promise<number> {
  const manual = manualContext(p, model);
  if (manual > 0) return manual;
  const key = `${p.id},${model}`;
  const hit = ctxCache.get(key);
  if (hit && Date.now() - hit.at < (hit.n ? 3_600_000 : 300_000)) return hit.n;
  const n = await fetchContextWindow(p, model);
  ctxCache.set(key, { n, at: Date.now() });
  return n;
}

/**
 * Claude Code sizes its context meter and auto-compact against a window it cannot be told
 * per request (it assumes NATIVE_WINDOW for unknown models). Reporting usage relative to the
 * real window makes both land at the right moment for every model, with no restart.
 */
/** the global hard cap wins over whatever the model reports (and fills in when it reports nothing) */
const capWindow = (w: number, cfg: Pick<RouterConfig, "maxContext">) =>
  cfg.maxContext > 0 ? (w > 0 ? Math.min(w, cfg.maxContext) : cfg.maxContext) : w;
const scaleFor = (window: number, native = NATIVE_WINDOW) => (window > 0 ? native / window : 1);
const scaleTok = (n: number, k: number) => (k === 1 || n <= 0 ? n : Math.max(1, Math.round(n * k)));

/* MARK: Anthropic -> OpenAI
*/

function systemText(sys: any): string {
  if (typeof sys === "string") return sys;
  if (Array.isArray(sys))
    return sys.map((b) => (b?.type === "text" ? b.text : "")).filter(Boolean).join("\n\n");
  return "";
}

function imagePart(b: AnyObj): AnyObj {
  const s = b.source ?? {};
  const url = s.type === "base64" ? `data:${s.media_type};base64,${s.data}` : s.url;
  return { type: "image_url", image_url: { url } };
}

function toolResultText(c: any): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c))
    return c
      .map((b) => (b?.type === "text" ? b.text : b?.type === "image" ? "[image attached below]" : ""))
      .filter(Boolean)
      .join("\n");
  return c == null ? "" : JSON.stringify(c);
}

function convertMessages(system: string, msgs: AnyObj[]): AnyObj[] {
  const out: AnyObj[] = [];
  if (system) out.push({ role: "system", content: system });

  for (const m of msgs) {
    const blocks: AnyObj[] =
      typeof m.content === "string"
        ? [{ type: "text", text: m.content }]
        : Array.isArray(m.content)
          ? m.content
          : [];

    if (m.role === "assistant") {
      const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("");
      const calls = blocks
        .filter((b) => b.type === "tool_use")
        .map((b) => ({
          id: b.id,
          type: "function",
          function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
        }));
      if (!text && !calls.length) continue; // thinking-only turn
      const msg: AnyObj = { role: "assistant", content: text || null };
      if (calls.length) msg.tool_calls = calls;
      out.push(msg);
      continue;
    }

    const parts: AnyObj[] = [];
    const tools: AnyObj[] = [];
    for (const b of blocks) {
      if (b.type === "text") parts.push({ type: "text", text: b.text });
      else if (b.type === "image") parts.push(imagePart(b));
      else if (b.type === "tool_result") {
        const body = toolResultText(b.content);
        tools.push({
          role: "tool",
          tool_call_id: b.tool_use_id,
          content: (b.is_error ? "Error: " : "") + (body || "(no output)"),
        });
        // OpenAI tool messages are text-only: images go to the next user message
        if (Array.isArray(b.content))
          for (const c of b.content) if (c?.type === "image") parts.push(imagePart(c));
      }
    }
    out.push(...tools); // tool results must directly follow the assistant tool_calls
    if (parts.length)
      out.push({
        role: "user",
        content: parts.length === 1 && parts[0]!.type === "text" ? parts[0]!.text : parts,
      });
  }

  // every tool_call needs an answer, otherwise most providers reply 400
  for (let i = 0; i < out.length; i++) {
    const m = out[i]!;
    if (m.role !== "assistant" || !m.tool_calls) continue;
    const answered = new Set<string>();
    let j = i + 1;
    while (out[j]?.role === "tool") answered.add(out[j++]!.tool_call_id);
    const missing = m.tool_calls
      .filter((c: AnyObj) => !answered.has(c.id))
      .map((c: AnyObj) => ({ role: "tool", tool_call_id: c.id, content: "(interrupted)" }));
    if (missing.length) {
      out.splice(j, 0, ...missing);
      i = j + missing.length - 1;
    }
  }
  return out;
}

// some providers choke on keywords they do not know
function cleanSchema(s: any): any {
  if (Array.isArray(s)) return s.map(cleanSchema);
  if (!s || typeof s !== "object") return s;
  const o: AnyObj = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === "$schema") continue;
    if (k === "format" && v === "uri") continue;
    o[k] = cleanSchema(v);
  }
  return o;
}

const isOpenAI = (p: RouterProvider) => /^https?:\/\/api\.openai\.com/i.test(p.baseUrl.trim());

function buildUpstream(body: AnyObj, p: RouterProvider, model: string): AnyObj {
  const req: AnyObj = {
    model,
    messages: convertMessages(systemText(body.system), body.messages ?? []),
    stream: !!body.stream,
  };

  let max = Number(body.max_tokens) || 0;
  const cap = Number(p.maxTokens) || 0;
  if (max && cap) max = Math.min(max, cap);
  if (max) req[isOpenAI(p) ? "max_completion_tokens" : "max_tokens"] = max;

  const reasoningOnly = isOpenAI(p) && /^(o\d|gpt-5)/i.test(model); // reject custom sampling
  if (!reasoningOnly) {
    if (typeof body.temperature === "number") req.temperature = body.temperature;
    if (typeof body.top_p === "number") req.top_p = body.top_p;
  }
  if (Array.isArray(body.stop_sequences) && body.stop_sequences.length)
    req.stop = body.stop_sequences.slice(0, 4);

  if (Array.isArray(body.tools) && body.tools.length) {
    req.tools = body.tools.map((t: AnyObj) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description ?? "",
        parameters: cleanSchema(t.input_schema ?? { type: "object", properties: {} }),
      },
    }));
    const tc = body.tool_choice;
    if (tc?.type === "any") req.tool_choice = "required";
    else if (tc?.type === "none") req.tool_choice = "none";
    else if (tc?.type === "tool" && tc.name)
      req.tool_choice = { type: "function", function: { name: tc.name } };
    else if (tc) req.tool_choice = "auto";
    if (tc?.disable_parallel_tool_use) req.parallel_tool_calls = false;
  }

  if (req.stream) req.stream_options = { include_usage: true };
  return req;
}

/* MARK: OpenAI -> Anthropic
*/

const mapStop = (finish: string | null | undefined, anyTool: boolean) =>
  finish === "length" ? "max_tokens" : anyTool ? "tool_use" : "end_turn";

function safeJson(s: any): AnyObj {
  if (s && typeof s === "object") return s;
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
}

function convertResponse(r: AnyObj, model: string, k: number): AnyObj {
  const ch = r.choices?.[0] ?? {};
  const m = ch.message ?? {};
  const content: AnyObj[] = [];
  const think = m.reasoning_content ?? m.reasoning;
  if (think) content.push({ type: "thinking", thinking: think, signature: "router" });
  if (typeof m.content === "string" && m.content) content.push({ type: "text", text: m.content });
  for (const tc of m.tool_calls ?? [])
    content.push({
      type: "tool_use",
      id: tc.id || `toolu_${rand()}`,
      name: tc.function?.name ?? "",
      input: safeJson(tc.function?.arguments),
    });
  if (!content.length) content.push({ type: "text", text: "" });
  return {
    id: `msg_${rand()}`,
    type: "message",
    role: "assistant",
    model,
    content,
    stop_reason: mapStop(ch.finish_reason, content.some((b) => b.type === "tool_use")),
    stop_sequence: null,
    usage: {
      input_tokens: scaleTok(r.usage?.prompt_tokens ?? 0, k),
      output_tokens: scaleTok(r.usage?.completion_tokens ?? 0, k),
    },
  };
}

/** Turns OpenAI deltas into a valid Anthropic event sequence. */
class AnthropicEmitter {
  private idx = -1;
  private open: "text" | "thinking" | "tool" | null = null;
  private tools = new Map<number, ToolState>();
  private cur: ToolState | null = null;
  anyTool = false;

  constructor(private send: (event: string, data: AnyObj) => void) {}

  begin(model: string, inputTokens: number) {
    this.send("message_start", {
      type: "message_start",
      message: {
        id: `msg_${rand()}`,
        type: "message",
        role: "assistant",
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: inputTokens, output_tokens: 1 },
      },
    });
    this.send("ping", { type: "ping" });
  }

  private delta(delta: AnyObj) {
    this.send("content_block_delta", { type: "content_block_delta", index: this.idx, delta });
  }

  private openBlock(kind: "text" | "thinking" | "tool", block: AnyObj) {
    this.close();
    this.idx++;
    this.open = kind;
    this.send("content_block_start", {
      type: "content_block_start",
      index: this.idx,
      content_block: block,
    });
  }

  close() {
    if (!this.open) return;
    if (this.open === "tool" && this.cur && !this.cur.sawArgs)
      this.delta({ type: "input_json_delta", partial_json: "{}" });
    if (this.open === "thinking") this.delta({ type: "signature_delta", signature: "router" });
    this.send("content_block_stop", { type: "content_block_stop", index: this.idx });
    this.open = null;
    this.cur = null;
  }

  text(s: string) {
    if (this.open !== "text") this.openBlock("text", { type: "text", text: "" });
    this.delta({ type: "text_delta", text: s });
  }

  thinking(s: string) {
    if (this.open !== "thinking") this.openBlock("thinking", { type: "thinking", thinking: "" });
    this.delta({ type: "thinking_delta", thinking: s });
  }

  tool(tc: AnyObj) {
    const key = Number.isInteger(tc.index) ? tc.index : 0;
    let t = this.tools.get(key);
    // some providers reuse index 0 for every call and tell them apart by id only
    if (t && tc.id && t.id && tc.id !== t.id) t = undefined;
    if (!t) {
      t = { id: "", name: "", started: false, pending: "", sawArgs: false };
      this.tools.set(key, t);
    }
    if (tc.id && !t.id) t.id = tc.id;
    const fn = tc.function ?? {};
    if (fn.name && !t.started) t.name += fn.name;

    if (!t.started && t.name) {
      this.openBlock("tool", {
        type: "tool_use",
        id: t.id || `toolu_${rand()}`,
        name: t.name,
        input: {},
      });
      t.started = true;
      this.cur = t;
      this.anyTool = true;
      if (t.pending) {
        this.delta({ type: "input_json_delta", partial_json: t.pending });
        t.sawArgs = true;
        t.pending = "";
      }
    }

    const args = typeof fn.arguments === "string" ? fn.arguments : fn.arguments ? JSON.stringify(fn.arguments) : "";
    if (!args) return;
    if (!t.started) t.pending += args;
    else if (this.cur === t && this.open === "tool") {
      this.delta({ type: "input_json_delta", partial_json: args });
      t.sawArgs = true;
    }
  }

  end(finish: string | null, usage: { in: number; out: number }) {
    this.close();
    if (this.idx < 0) {
      this.openBlock("text", { type: "text", text: "" });
      this.close();
    }
    this.send("message_delta", {
      type: "message_delta",
      delta: { stop_reason: mapStop(finish, this.anyTool), stop_sequence: null },
      usage: { input_tokens: usage.in, output_tokens: usage.out },
    });
    this.send("message_stop", { type: "message_stop" });
  }
}

interface ToolState {
  id: string;
  name: string;
  started: boolean;
  pending: string;
  sawArgs: boolean;
}

const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache",
  connection: "keep-alive",
};

function streamResponse(
  up: Response,
  incoming: string,
  ac: AbortController,
  estIn: number,
  tag: string,
  k: number,
  window: number,
): Response {
  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      let closed = false;
      const send = (event: string, data: AnyObj) => {
        if (closed) return;
        try {
          ctrl.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const em = new AnthropicEmitter(send);
      em.begin(incoming, scaleTok(estIn, k));
      timer = setInterval(() => send("ping", { type: "ping" }), 10_000);

      let finish: string | null = null;
      const usage = { in: 0, out: 0 };
      let outChars = 0;

      try {
        if (!up.body) throw new Error("empty upstream body");
        const reader = up.body.getReader();
        const dec = new TextDecoder();
        let buf = "";

        outer: for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });

          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).replace(/\r$/, "");
            buf = buf.slice(nl + 1);
            if (!line.startsWith("data:")) continue; // comments / keep-alives
            const payload = line.slice(5).trim();
            if (!payload) continue;
            if (payload === "[DONE]") break outer;

            let ev: AnyObj;
            try {
              ev = JSON.parse(payload);
            } catch {
              continue;
            }
            if (ev.error) throw new Error(ev.error.message ?? JSON.stringify(ev.error));
            if (ev.usage) {
              usage.in = ev.usage.prompt_tokens ?? usage.in;
              usage.out = ev.usage.completion_tokens ?? usage.out;
            }
            const ch = ev.choices?.[0];
            if (!ch) continue;
            const d = ch.delta ?? {};
            const think = d.reasoning_content ?? d.reasoning;
            if (typeof think === "string" && think) {
              outChars += think.length;
              em.thinking(think);
            }
            if (typeof d.content === "string" && d.content) {
              outChars += d.content.length;
              em.text(d.content);
            }
            for (const tc of d.tool_calls ?? []) em.tool(tc);
            if (ch.finish_reason) finish = ch.finish_reason;
          }
        }
        const reportedIn = usage.in || estIn;
        const reportedOut = usage.out || Math.ceil(outChars / 4);
        const realInput = usage.in || 0;
        const claudeInput = scaleTok(reportedIn, k);
        const realPct = window > 0 && realInput > 0 ? `${(realInput / window * 100).toFixed(2)}%` : "n/a";
        log(`${tag} TOKEN_CONTEXT | claude_code_input_tokens=${claudeInput} | provider_actual_input_tokens=${realInput || "n/a"} | provider_context_window=${window || "unknown"} | provider_context_used=${realPct} | scale=${k.toFixed(6)} | provider_output_tokens=${usage.out || "n/a"} | claude_code_output_tokens=${scaleTok(reportedOut, k)} | input_source=${usage.in ? "provider_usage" : "estimate_chars_div4"}`);
        em.end(finish, {
          in: scaleTok(reportedIn, k),
          out: scaleTok(reportedOut, k),
        });
      } catch (e) {
        if (!ac.signal.aborted) {
          const message = (e as Error).message;
          log(`${tag} stream error: ${message}`);
          send("error", { type: "error", error: { type: "api_error", message: `[router] ${message}` } });
        }
      } finally {
        clearInterval(timer);
        closed = true;
        try {
          ctrl.close();
        } catch {}
      }
    },
    cancel() {
      clearInterval(timer);
      ac.abort(); // Claude Code pressed Esc - stop paying for tokens
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}

// provider ignored stream:true and answered with plain JSON
function synthesizeStream(json: AnyObj, incoming: string, estIn: number, k: number): Response {
  const out: string[] = [];
  const em = new AnthropicEmitter((e, d) => out.push(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`));
  em.begin(incoming, scaleTok(estIn, k));
  const ch = json.choices?.[0] ?? {};
  const m = ch.message ?? {};
  const think = m.reasoning_content ?? m.reasoning;
  if (think) em.thinking(think);
  if (typeof m.content === "string" && m.content) em.text(m.content);
  (m.tool_calls ?? []).forEach((tc: AnyObj, i: number) =>
    em.tool({ index: i, id: tc.id, function: tc.function }),
  );
  em.end(ch.finish_reason, {
    in: scaleTok(json.usage?.prompt_tokens ?? estIn, k),
    out: scaleTok(json.usage?.completion_tokens ?? 0, k),
  });
  return new Response(out.join(""), { headers: SSE_HEADERS });
}

/* MARK: http handler
*/

const errType = (s: number) =>
  s === 400 ? "invalid_request_error"
  : s === 401 ? "authentication_error"
  : s === 403 ? "permission_error"
  : s === 404 ? "not_found_error"
  : s === 413 ? "request_too_large"
  : s === 429 ? "rate_limit_error"
  : s === 529 ? "overloaded_error"
  : "api_error";

const errorResponse = (status: number, message: string) =>
  Response.json({ type: "error", error: { type: errType(status), message } }, { status });

function extractError(text: string): string {
  try {
    const j = JSON.parse(text);
    const e = j.error ?? j;
    return String(e?.message ?? (typeof e === "string" ? e : JSON.stringify(e))).slice(0, 600);
  } catch {
    return text.slice(0, 600) || "empty response";
  }
}

const estimateTokens = (body: AnyObj) =>
  Math.ceil(JSON.stringify([body.system ?? "", body.messages ?? [], body.tools ?? []]).length / 4);

function upstreamEndpoint(p: RouterProvider): string {
  const base = p.baseUrl.trim().replace(/\/+$/, "");
  return /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`;
}

async function handleMessages(req: Request, cfg: RouterConfig): Promise<Response> {
  let body: AnyObj;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, "Invalid JSON body");
  }

  const incoming = str(body.model);

  // WebSearch hook: the nested web_search call never reaches the LLM provider,
  // a search provider answers it in the Anthropic server-tool format
  if (cfg.webSearch.enabled && isWebSearchRequest(body)) {
    const ac = new AbortController();
    req.signal.addEventListener("abort", () => ac.abort());
    return handleWebSearch(body, incoming, cfg.webSearch, ac.signal, log);
  }

  const target = resolveModel(cfg, incoming, lastProvider);
  if (!target) return errorResponse(400, "Router has no providers - add one in claude-config");
  const { provider, model } = target;
  if (!provider.baseUrl) return errorResponse(400, `Provider "${provider.name}" has no Base URL`);
  if (!model) return errorResponse(400, `Provider "${provider.name}" has no models configured`);

  // the provider follows the chosen model; background (alias) calls stay with it
  if (target.explicit) setLastProvider(provider.id);

  const rawWindow = cfg.scaleUsage ? await contextFor(provider, model) : 0;
  const window = cfg.scaleUsage ? capWindow(rawWindow, cfg) : 0;
  const k = scaleFor(window, nativeFor(incoming, req));
  const ctxSrc =
    cfg.maxContext > 0 && window === cfg.maxContext && rawWindow !== window
      ? `capped by maxContext=${cfg.maxContext}, model=${rawWindow || "unknown"}`
      : manualContext(provider, model) > 0
        ? "manual"
        : "provider";

  const tag = `${incoming || "(none)"} -> ${provider.id},${model}${window ? ` [ctx ${window} ${ctxSrc}]` : ""}`;
  if (cfg.logSystemPrompts) logSystemPrompt(body, "MESSAGES", tag); // always the full, unfiltered request
  recordTools(parseTools(body.tools));
  const toolFilter = applyToolFilter(body, cfg.disabledTools);
  body = toolFilter.body;
  const t0 = Date.now();
  const ac = new AbortController();
  req.signal.addEventListener("abort", () => ac.abort());

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (provider.apiKey) headers.authorization = `Bearer ${provider.apiKey}`;
  if (body.stream) headers.accept = "text/event-stream";

  let up: Response;
  try {
    up = await fetch(upstreamEndpoint(provider), {
      method: "POST",
      headers,
      body: JSON.stringify(buildUpstream(body, provider, model)),
      signal: ac.signal,
    });
  } catch (e) {
    const message = `${provider.name} unreachable: ${(e as Error).message}`;
    log(`${tag} ✗ ${message}`);
    return errorResponse(502, message);
  }

  if (!up.ok) {
    const message = `[${provider.name}] ${extractError(await up.text().catch(() => ""))}`;
    log(`${tag} ✗ ${up.status} ${message}`);
    return errorResponse(up.status, message);
  }

  const estIn = estimateTokens(body);
  const initialClaudeEstimate = scaleTok(estIn, k);
  const initialPct = window > 0 ? `${(estIn / window * 100).toFixed(2)}%` : "n/a";
  log(`${tag}${body.stream ? " (stream)" : ""} ${up.status} in ${Date.now() - t0}ms | context_estimate_chars_div4=${estIn} | claude_code_input_estimate=${initialClaudeEstimate} | provider_context_window=${window || "unknown"} | estimated_provider_context_used=${initialPct} | scale=${k.toFixed(6)} | tools_sent=${toolFilter.kept}/${toolFilter.total}`);

  if (!body.stream) {
    const raw = await up.json();
    const upstreamIn = Number(raw.usage?.prompt_tokens ?? 0);
    const upstreamOut = Number(raw.usage?.completion_tokens ?? 0);
    const realPct = window > 0 && upstreamIn > 0 ? `${(upstreamIn / window * 100).toFixed(2)}%` : "n/a";
    log(`${tag} TOKEN_CONTEXT | claude_code_input_tokens=${scaleTok(upstreamIn || estIn, k)} | provider_actual_input_tokens=${upstreamIn || "n/a"} | provider_context_window=${window || "unknown"} | provider_context_used=${realPct} | scale=${k.toFixed(6)} | provider_output_tokens=${upstreamOut || "n/a"} | claude_code_output_tokens=${upstreamOut ? scaleTok(upstreamOut, k) : "n/a"} | input_source=${upstreamIn ? "provider_usage" : "estimate_chars_div4"}`);
    return Response.json(convertResponse(raw, incoming, k));
  }
  if (!(up.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const raw = await up.json();
    const upstreamIn = Number(raw.usage?.prompt_tokens ?? 0);
    const upstreamOut = Number(raw.usage?.completion_tokens ?? 0);
    const realPct = window > 0 && upstreamIn > 0 ? `${(upstreamIn / window * 100).toFixed(2)}%` : "n/a";
    log(`${tag} TOKEN_CONTEXT | claude_code_input_tokens=${scaleTok(upstreamIn || estIn, k)} | provider_actual_input_tokens=${upstreamIn || "n/a"} | provider_context_window=${window || "unknown"} | provider_context_used=${realPct} | scale=${k.toFixed(6)} | provider_output_tokens=${upstreamOut || "n/a"} | claude_code_output_tokens=${upstreamOut ? scaleTok(upstreamOut, k) : "n/a"} | input_source=${upstreamIn ? "provider_usage" : "estimate_chars_div4"}`);
    return synthesizeStream(raw, incoming, estIn, k);
  }
  return streamResponse(up, incoming, ac, estIn, tag, k, window);
}

let cache: { mtime: number; cfg: RouterConfig } | null = null;
/** hot reload: provider edits in the configurator apply to the very next request */
function currentConfig(): RouterConfig {
  try {
    const m = statSync(CFG_FILE).mtimeMs;
    if (!cache || cache.mtime !== m) cache = { mtime: m, cfg: loadRouter() };
  } catch {}
  return cache?.cfg ?? loadRouter();
}

export async function handleRequest(
  req: Request,
  cfg: RouterConfig = currentConfig(),
): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (req.method === "GET" && path === "/health")
    return Response.json({ ok: true, app: APP_ID, port: cfg.port, pid: process.pid });

  const given =
    req.headers.get("x-api-key") ??
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    "";
  if (given !== cfg.token) return errorResponse(401, "Invalid router token");

  if (req.method === "POST" && path === "/__shutdown") {
    setTimeout(() => process.exit(0), 100);
    return Response.json({ ok: true });
  }

  if (req.method === "GET" && path === "/v1/models") {
    const ids = new Map<string, number>();
    for (const p of cfg.providers)
      for (const m of modelNames(p)) ids.set(`${p.id},${m}`, capWindow(knownContext(p, m), cfg));
    const data = [...ids].map(([id, n]) => ({
      type: "model",
      id,
      display_name: id,
      created_at: "2025-01-01T00:00:00Z",
      ...(n ? { max_input_tokens: n } : {}),
    }));
    return Response.json({
      data,
      has_more: false,
      first_id: data[0]?.id ?? null,
      last_id: data[data.length - 1]?.id ?? null,
    });
  }

  if (req.method === "POST" && path === "/v1/messages/count_tokens") {
    const body = await req.json().catch(() => ({}));
    let k = 1;
    const t = cfg.scaleUsage ? resolveModel(cfg, str(body.model), lastProvider) : null;
    if (t) k = scaleFor(capWindow(await contextFor(t.provider, t.model), cfg), nativeFor(str(body.model), req));
    if (cfg.logSystemPrompts) logSystemPrompt(body, "COUNT_TOKENS", str(body.model) || "(none)");
    const estimate = estimateTokens(applyToolFilter(body, cfg.disabledTools).body);
    const reported = scaleTok(estimate, k);
    const window = t ? capWindow(await contextFor(t.provider, t.model), cfg) : 0;
    const realPct = window > 0 ? `${(estimate / window * 100).toFixed(2)}%` : "n/a";
    log(`${str(body.model) || "(none)"} COUNT_TOKENS | claude_code_input_estimate=${reported} | provider_input_estimate=${estimate} | provider_context_window=${window || "unknown"} | estimated_provider_context_used=${realPct} | source=router_estimate_not_provider_tokenizer`);
    return Response.json({ input_tokens: reported });
  }

  if (req.method === "POST" && path === "/v1/messages") return handleMessages(req, cfg);

  return errorResponse(404, `Unknown route: ${req.method} ${path}`);
}

/* MARK: server (headless mode)
*/

export function runRouter() {
  mkdirSync(ROUTER_DIR, { recursive: true });
  const cfg = loadRouter();
  lastProvider = readActiveId();

  process.on("uncaughtException", (e) => log(`uncaught: ${(e as Error)?.stack ?? e}`));
  process.on("unhandledRejection", (e) => log(`unhandled: ${(e as Error)?.stack ?? e}`));

  try {
    Bun.serve({
      hostname: "127.0.0.1", // local only
      port: cfg.port,
      idleTimeout: 0, // reasoning models may stay silent for minutes
      fetch: (req) =>
        handleRequest(req).catch((e) => {
          log(`handler error: ${(e as Error).stack ?? e}`);
          return errorResponse(500, `Router error: ${(e as Error).message}`);
        }),
    });
  } catch (e) {
    log(`cannot listen on :${cfg.port} - ${(e as Error).message} (already running?)`);
    process.exit(1);
  }

  writeFileSync(PID_FILE, String(process.pid));
  const bye = () => {
    try {
      unlinkSync(PID_FILE);
    } catch {}
  };
  process.on("exit", bye);
  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
  log(`router listening on 127.0.0.1:${cfg.port} (pid ${process.pid})`);
}

/* MARK: start / stop / autostart (Windows)
*/

const isWin = process.platform === "win32";
const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_NAME = "ClaudeConfigRouter";
const WSCRIPT = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wscript.exe");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** command that starts this very program in router mode (compiled .exe or `bun script`) */
function selfCommand(): string[] {
  const main = String((globalThis as any).Bun?.main ?? "");
  const compiled = /~BUN|\$bunfs/i.test(main);
  return compiled || !main ? [process.execPath, "--router"] : [process.execPath, main, "--router"];
}

const quoted = (args: string[]) => args.map((a) => `"${a}"`).join(" ");

// wscript with window style 0 = no window at all, not even a flash
function writeLauncher(): string {
  mkdirSync(ROUTER_DIR, { recursive: true });
  const vbs =
    `Set sh = CreateObject("WScript.Shell")\r\n` +
    `sh.Run "${quoted(selfCommand()).replace(/"/g, '""')}", 0, False\r\n`;
  // UTF-16 + BOM: profile paths with Cyrillic etc. survive
  writeFileSync(VBS_FILE, "\ufeff" + vbs, "utf16le");
  return VBS_FILE;
}

export function autostartInstalled(): boolean {
  if (!isWin) return false;
  try {
    return spawnSync("reg", ["query", RUN_KEY, "/v", RUN_NAME], { windowsHide: true }).status === 0;
  } catch {
    return false;
  }
}

export function installAutostart(): boolean {
  if (!isWin) return false;
  try {
    const value = existsSync(WSCRIPT)
      ? `"${WSCRIPT}" //B //Nologo "${writeLauncher()}"`
      : quoted(selfCommand());
    return (
      spawnSync(
        "reg",
        ["add", RUN_KEY, "/v", RUN_NAME, "/t", "REG_SZ", "/d", value, "/f"],
        { windowsHide: true },
      ).status === 0
    );
  } catch {
    return false;
  }
}

export function removeAutostart() {
  if (!isWin) return;
  try {
    spawnSync("reg", ["delete", RUN_KEY, "/v", RUN_NAME, "/f"], { windowsHide: true });
    if (existsSync(VBS_FILE)) unlinkSync(VBS_FILE);
  } catch {}
}

export async function routerHealth(port: number): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) });
    return ((await r.json()) as AnyObj)?.app === APP_ID;
  } catch {
    return false;
  }
}

export async function startRouter(cfg: RouterConfig): Promise<boolean> {
  if (await routerHealth(cfg.port)) return true;
  try {
    if (isWin && existsSync(WSCRIPT)) {
      spawn(WSCRIPT, ["//B", "//Nologo", writeLauncher()], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }).unref();
    } else {
      const [cmd, ...args] = selfCommand();
      spawn(cmd!, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
    }
  } catch (e) {
    log(`start failed: ${(e as Error).message}`);
    return false;
  }
  for (let i = 0; i < 25; i++) {
    await sleep(200);
    if (await routerHealth(cfg.port)) return true;
  }
  return false;
}

export async function stopRouter(cfg: RouterConfig): Promise<void> {
  if (!(await routerHealth(cfg.port))) return;
  try {
    await fetch(`${routerUrl(cfg)}/__shutdown`, {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.token}` },
      signal: AbortSignal.timeout(1500),
    });
  } catch {}
  for (let i = 0; i < 10; i++) {
    if (!(await routerHealth(cfg.port))) return;
    await sleep(200);
  }
  try {
    const pid = Number(readFileSync(PID_FILE, "utf8"));
    if (pid) process.kill(pid);
  } catch {}
}