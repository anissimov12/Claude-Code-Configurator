/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { CFG_FILE, DEFAULT_PORT, ROUTER_DIR } from "./paths";
import { log } from "./logging";
import { rand, str } from "./util";
import type {
  AnyObj,
  DesktopAlias,
  ModelSampling,
  RouterConfig,
  RouterProvider,
  SystemPromptConfig,
} from "./types";
import { parseWebSearch } from "../websearch";
import { isServerSearchTool } from "../tools/parse";
import { makeDesktopId } from "../network/desktop";
import { parseLadder } from "../convert/effort";

export const routerUrl = (c: Pick<RouterConfig, "port">) => `http://127.0.0.1:${c.port}`;

export function parseContexts(x: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (x && typeof x === "object")
    for (const [k, v] of Object.entries(x as AnyObj)) {
      const n = Number(v);
      if (k && Number.isFinite(n) && n > 0) out[k] = String(Math.floor(n));
    }
  return out;
}

export function parseNames(x: unknown): string[] {
  const out: string[] = [];
  if (Array.isArray(x))
    for (const v of x) {
      const n = str(v).trim();
      if (n && !out.includes(n)) out.push(n);
    }
  return out;
}

const SAMPLING_KEYS: [keyof ModelSampling, string][] = [
  ["temperature", "temperature"],
  ["topP", "top_p"],
  ["topK", "top_k"],
];

/** per-model sampling numbers: any number (temperature can be 0); empty = not set */
export function parseSampling(x: unknown): Record<string, ModelSampling> | undefined {
  if (!x || typeof x !== "object") return undefined;
  const out: Record<string, ModelSampling> = {};
  for (const [name, row] of Object.entries(x as AnyObj)) {
    if (!name || !row || typeof row !== "object") continue;
    const s: ModelSampling = {};
    for (const [key, rawKey] of SAMPLING_KEYS) {
      const v = (row as AnyObj)[key] ?? (row as AnyObj)[rawKey];
      if (v === undefined || v === null || str(v).trim() === "") continue;
      const n = Number(v);
      if (Number.isFinite(n)) s[key] = String(n);
    }
    if (Object.keys(s).length) out[name] = s;
  }
  return Object.keys(out).length ? out : undefined;
}

/** per-model reasoning ladders: free text, lowest rung first; an empty one is dropped */
export function parseEfforts(x: unknown): Record<string, string> | undefined {
  if (!x || typeof x !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const [name, v] of Object.entries(x as AnyObj)) {
    const ladder = parseLadder(typeof v === "string" ? v : "").join(",");
    if (name && ladder) out[name] = ladder;
  }
  return Object.keys(out).length ? out : undefined;
}

/** the System Prompt hook rows; an old file without them = the hook off, nothing saved */
export function parseSystemPrompt(x: unknown): SystemPromptConfig {
  const raw = (x && typeof x === "object" ? x : {}) as AnyObj;
  return {
    enabled: raw.enabled === true,
    useLean: raw.useLean === true,
    custom: typeof raw.custom === "string" ? raw.custom : "",
  };
}

/**
 * The Claude Desktop Router rows. The fake ID is always the hash of the pair, so a row that was
 * written by an older version (or by hand) is brought back into that shape instead of being
 * dropped - the router resolves the ID it hands out.
 */
export function parseDesktop(x: unknown): { enabled: boolean; aliases: DesktopAlias[] } {
  const raw = (x && typeof x === "object" ? x : {}) as AnyObj;
  const aliases: DesktopAlias[] = [];
  const seen = new Set<string>();
  for (const row of Array.isArray(raw.aliases) ? raw.aliases : []) {
    if (!row || typeof row !== "object") continue;
    const provider = str((row as AnyObj).provider).trim();
    const model = str((row as AnyObj).model).trim();
    if (!provider || !model) continue;
    const id = makeDesktopId(provider, model);
    // keep whatever IDs this row carried before (an edited pair, a hand-written ID): Claude
    // Desktop already has them in its model list, and they must keep resolving to this row
    const legacy = [
      str((row as AnyObj).id).trim(),
      ...(Array.isArray((row as AnyObj).ids)
        ? (row as AnyObj).ids.map((x: unknown) => str(x).trim())
        : []),
    ].filter((x) => x && x !== id && !seen.has(x.toLowerCase()));
    if (seen.has(id)) continue;
    seen.add(id);
    for (const x of legacy) seen.add(x.toLowerCase());
    aliases.push({ id, ...(legacy.length ? { ids: legacy } : {}), provider, model });
  }
  return { enabled: raw.enabled === true, aliases };
}

/* router.json is the working copy; saveRouter keeps the previous good state in router.json.bak.
 * A damaged, half-written or briefly locked file (a bad hand-edit, an interrupted rename, an
 * antivirus lock on Windows) must NOT read as "empty config": the router would answer "Router
 * has no providers" and the very next save (a probe, the SP hook) would persist that emptiness
 * over the real settings. So: read the file, fall back to the backup copy, start empty only if
 * neither parses; a parsed but non-object payload ("null", a stray number) counts as damaged. */
let damagedLogged = ""; // one log line per bad mtime, so the 2 s pollers do not spam the log
function readRouterJson(): AnyObj {
  const tryParse = (path: string): AnyObj | null => {
    try {
      const raw = readFileSync(path, "utf8").trim();
      // "" = a truncated write (a real save always stores the whole object): that is damage,
      // not an empty config - the backup below knows better. Non-object JSON ("null", 5) too.
      if (!raw) return null;
      const j = JSON.parse(raw);
      return j && typeof j === "object" && !Array.isArray(j) ? j : null;
    } catch {
      return null;
    }
  };
  const direct = tryParse(CFG_FILE);
  if (direct) {
    damagedLogged = ""; // healthy again: a new damage later gets its own log line
    return direct;
  }
  const copy = tryParse(CFG_FILE + ".bak");
  if (copy) {
    let mark = "missing";
    try {
      mark = String(statSync(CFG_FILE).size); // only warn about a damaged file, not a fresh start
    } catch {}
    if (mark !== "missing" && mark !== damagedLogged) {
      damagedLogged = mark;
      log(`${CFG_FILE} is not valid JSON - using ${CFG_FILE}.bak instead`);
    }
    return copy;
  }
  return {};
}

export function loadRouter(): RouterConfig {
  const raw = readRouterJson();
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
      probed: (() => {
        const x = parseContexts(p.probed);
        return Object.keys(x).length ? x : undefined;
      })(),
      sampling: parseSampling(p.sampling),
      efforts: parseEfforts(p.efforts),
    }));
  const port = Number(raw.port);
  return {
    enabled: raw.enabled === true,
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_PORT,
    token: str(raw.token) || `sk-router-${rand(16)}`,
    active: providers.some((p) => p.id === raw.active) ? raw.active : (providers[0]?.id ?? ""),
    scaleUsage: raw.scaleUsage !== false,
    maxContext: Number(raw.maxContext) >= 1024 ? Math.floor(Number(raw.maxContext)) : 0,
    claudePassthrough: raw.claudePassthrough === true,
    anthropicUrl:
      // the login (Authorization) rides to this URL: plain http only for a local test endpoint
      typeof raw.anthropicUrl === "string" &&
      /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$))/i.test(raw.anthropicUrl.trim())
        ? raw.anthropicUrl.trim()
        : undefined,
    hideLogin: raw.hideLogin === true,
    autostart: typeof raw.autostart === "boolean" ? raw.autostart : undefined,
    suffix1m: raw.suffix1m === true,
    logSystemPrompts: raw.logSystemPrompts === true, // on by default
    disabledTools: parseNames(raw.disabledTools).filter((n) => !isServerSearchTool(n)),
    ignoreMcp: raw.ignoreMcp === true,
    webSearch: parseWebSearch(raw.webSearch),
    desktop: parseDesktop(raw.desktop),
    systemPrompt: parseSystemPrompt(raw.systemPrompt),
    effortRouting: raw.effortRouting === true,
    ui: {
      disableBadges: raw.ui?.disableBadges === true,
      disableNotes: raw.ui?.disableNotes === true,
      hideDesktop: raw.ui?.hideDesktop === true,
      ignoreUpdate: raw.ui?.ignoreUpdate === true,
      configRow: raw.ui?.configRow === true,
    },
    lastSeenSystemPrompt:
      typeof raw.lastSeenSystemPrompt === "string" && raw.lastSeenSystemPrompt
        ? raw.lastSeenSystemPrompt
        : undefined,
    setupPending: raw.setupPending === true ? true : undefined,
    providers,
    backup: raw.backup && typeof raw.backup === "object" ? raw.backup : undefined,
    backupHelper:
      typeof raw.backupHelper === "string" && raw.backupHelper ? raw.backupHelper : undefined,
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
