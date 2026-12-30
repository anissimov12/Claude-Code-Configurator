/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { CLAUDE_SETTINGS_FILE, FACTORS_FILE } from "../system/paths";
import { readProbed, writeProbed } from "../system/config";
import { probeHeaders } from "./upstream";
import type { RouterConfig, RouterProvider } from "../system/types";

/** the window Claude Code assumes for every model name it does not know */
export const NATIVE_WINDOW = 200_000;
/** the window Claude Code assumes for a model name ending in [1m] */
export const NATIVE_WINDOW_1M = 1_000_000;

/**
 * The window Claude Code believes the requested model has. With [1m] it assumes 1M. The suffix
 * may arrive in the model name or be stripped client-side and replaced by the context-1m beta
 * header, so both are checked.
 */
export const nativeFor = (incoming: string, req: Request) =>
  /\[1m\]\s*$/i.test(incoming) || /context-1m/i.test(req.headers.get("anthropic-beta") ?? "")
    ? NATIVE_WINDOW_1M
    : NATIVE_WINDOW;


export const CTX_FIELDS = [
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

export function pickNumber(o: any, depth = 0): number {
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

export const isLocalUrl = (u: string) => /^https?:\/\/(localhost|127\.|\[::1\])/i.test(u);

/** the /models endpoint of a provider (the base URL without /chat/completions) */
export const modelsEndpoint = (p: RouterProvider) =>
  p.baseUrl.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");

/** the items of a /models answer, whatever shape the provider uses */
export function modelItems(list: any): any[] {
  if (Array.isArray(list?.data)) return list.data;
  if (Array.isArray(list?.models)) return list.models;
  if (Array.isArray(list)) return list;
  return [];
}

/** the model ID of one /models item */
export const modelItemId = (m: any) =>
  String(m?.id ?? m?.name ?? m?.model ?? "")
    .replace(/^models\//, "")
    .trim();

/**
 * Every model the provider offers (ID + pretty name when it gives one). null means the
 * provider refused or did not answer: an empty [] means it answered with nothing loaded.
 * The two are different states - a UI must not hide a provider that refused.
 * One retry: hosted providers (OpenRouter in particular) answer a first knock with a 403
 * bot-check or a 5xx now and then; without the retry that reads as "this provider has no
 * models" and its rows never load.
 */
export async function fetchModelRows(p: RouterProvider): Promise<{ id: string; label?: string }[] | null> {
  const base = modelsEndpoint(p);
  if (!base) return null;
  const headers: Record<string, string> = { ...probeHeaders(p) };
  if (p.apiKey) headers.authorization = `Bearer ${p.apiKey}`;
  const once = async (): Promise<{ id: string; label?: string }[] | null> => {
    try {
      // big catalogs (OpenRouter lists hundreds of models) do not fit into 8 s on a slow link
      const r = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) return null;
      const out: { id: string; label?: string }[] = [];
      for (const m of modelItems(await r.json())) {
        const id = modelItemId(m);
        if (!id || out.some((x) => x.id === id)) continue;
        const nm = typeof m?.name === "string" ? m.name.trim() : "";
        out.push({ id, label: nm && nm !== id ? nm : undefined });
      }
      return out;
    } catch {
      return null;
    }
  };
  const first = await once();
  if (first) return first;
  await new Promise((r) => setTimeout(r, 500));
  return await once();
}

/** every model ID the provider offers; empty when it does not answer /models */
export async function fetchModelList(p: RouterProvider): Promise<string[]> {
  return (await fetchModelRows(p))?.map((m) => m.id) ?? [];
}

/** Asks the provider for the model's context window. 0 = it does not say. */
export async function fetchContextWindow(p: RouterProvider, model: string): Promise<number> {
  const base = modelsEndpoint(p);
  if (!base || !model) return 0;
  const headers: Record<string, string> = { ...probeHeaders(p) };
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

  const list: any = await get(`${base}/models`);
  const items: any[] = modelItems(list);
  const hit = items.find((m) =>
    [m?.id, m?.name, m?.model].some((x) => x === model || x === `models/${model}`),
  );
  let n = pickNumber(hit);
  if (n) return n;
  // encodeURIComponent, not encodeURI: provider IDs carry slashes (OpenRouter
  // "deepseek/deepseek-chat"), and encodeURI leaves them - the probe would address a path
  // segment that does not exist and every such model would report no window
  n = pickNumber(await get(`${base}/models/${encodeURIComponent(model)}`));
  if (n) return n;
  if (isLocalUrl(base)) {
    let origin = "";
    try {
      origin = new URL(base).origin;
    } catch {}
    if (origin) {
      n = pickNumber(await get(`${origin}/api/v0/models/${encodeURIComponent(model)}`)); // LM Studio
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

export const ctxCache = new Map<string, { n: number; at: number }>();

export const ctxKey = (m: string) => m.trim().replace(/\[1m\]$/i, "").toLowerCase();

/**
 * Manual context window for a model. Looked up by exact name, then case-insensitively
 * (Claude Code may change case / add a [1m] suffix). A model that has no row of its own
 * (alias, primary, background haiku call) inherits the provider's manual value when all of
 * the provider's manual values agree - otherwise it would silently fall back to whatever
 * the provider API reports (e.g. 64000) while every listed model says 1000000.
 */
export function manualContext(p: RouterProvider, model: string): number {
  const exact = Number(p.contexts[model]);
  if (exact > 0) return exact;
  const want = ctxKey(model);
  for (const [k, v] of Object.entries(p.contexts))
    if (ctxKey(k) === want && Number(v) > 0) return Number(v);
  const vals = [...new Set(Object.values(p.contexts).map(Number).filter((n) => n > 0))];
  return vals.length === 1 ? vals[0]! : 0;
}

/** manual value, else what the provider reported (cached or persisted), without any network */
export function knownContext(p: RouterProvider, model: string): number {
  const manual = manualContext(p, model);
  if (manual > 0) return manual;
  const probed = Number(p.probed?.[model]);
  if (probed > 0) return probed;
  const want = ctxKey(model);
  for (const [k, v] of Object.entries(p.probed ?? {}))
    if (ctxKey(k) === want && Number(v) > 0) return Number(v);
  return ctxCache.get(`${p.id},${model}`)?.n ?? 0;
}

export async function contextFor(p: RouterProvider, model: string): Promise<number> {
  const manual = manualContext(p, model);
  if (manual > 0) return manual;
  const key = `${p.id},${model}`;
  const hit = ctxCache.get(key);
  if (hit && Date.now() - hit.at < (hit.n ? 3_600_000 : 300_000)) return hit.n;
  const n = await fetchContextWindow(p, model);
  ctxCache.set(key, { n, at: Date.now() });
  if (n) rememberProbe(p, model, n);
  return n;
}

/**
 * Persists a freshly probed window into provider.probed (probed.json), so the TUI and
 * /v1/models can show "{provider} · {context}" even when the user never typed a manual value.
 * A manual contexts row always wins (manualContext), so this only fills in probes.
 */
export function rememberProbe(p: RouterProvider, model: string, n: number) {
  if (!n || n < 1024) return;
  if (manualContext(p, model) > 0) return; // manual wins: no reason to store the probe
  if (p.probed?.[model] === String(n)) return; // already stored
  p.probed = { ...(p.probed ?? {}), [model]: String(n) }; // this request's config object sees it at once
  try {
    // probed.json, not router.json: the file with the API keys is not rewritten from the request path,
    // and a configurator save cannot wipe what was learned here
    const all = readProbed();
    all[p.id] = { ...(all[p.id] ?? {}), [model]: String(n) };
    writeProbed(all);
  } catch {}
}

/**
 * Claude Code sizes its context meter and auto-compact against a window it cannot be told
 * per request (it assumes NATIVE_WINDOW for unknown models). Reporting usage relative to the
 * real window makes both land at the right moment for every model, with no restart.
 */
/** the global hard cap wins over whatever the model reports (and fills in when it reports nothing) */
export const capWindow = (w: number, cfg: Pick<RouterConfig, "maxContext">) =>
  cfg.maxContext > 0 ? (w > 0 ? Math.min(w, cfg.maxContext) : cfg.maxContext) : w;
/**
 * `compact` is the auto-compact window Claude Code was told for this model (0 = none/auto): it
 * compacts at min(native, compact) *Claude-scale* tokens, and the plain native/window factor puts
 * that point at compact/native of the real window (200k of a 1M-native model = 20%: "plenty of room
 * left, yet it compacts"). A set value means "compact at that many real tokens": the factor makes
 * Claude's compaction point (compact) land on min(compact, real window) real tokens.
 */
export const scaleFor = (window: number, native = NATIVE_WINDOW, compact = 0) =>
  window > 0 ? (compact > 0 && compact < native ? compact / Math.min(compact, window) : native / window) : 1;
export const scaleTok = (n: number, k: number) => (k === 1 || n <= 0 ? n : Math.max(1, Math.round(n * k)));

/* Claude Code's auto-compact window as settings.json carries it: modelSettings[model].autoCompactWindow
 * (what /autocompact saves), else the top-level autoCompactWindow, else env.CLAUDE_CODE_AUTO_COMPACT_WINDOW.
 * Numbers of at least 100000 count; "auto" / junk = none. Re-read on mtime change (hot, like router.json). */
const ACW_MIN = 100_000;
const acwNum = (v: unknown): number => {
  if (typeof v === "string") {
    const m = /^\s*(\d+(?:\.\d+)?)\s*([km])?\s*$/i.exec(v);
    if (!m) return 0;
    v = Number(m[1]) * (/k/i.test(m[2] ?? "") ? 1e3 : /m/i.test(m[2] ?? "") ? 1e6 : 1);
  }
  const n = Number(v);
  return Number.isFinite(n) && n >= ACW_MIN ? Math.floor(n) : 0;
};
const acwKey = (m: string) => m.trim().replace(/\[1m\]$/i, "").toLowerCase();
let acwSeen = -1;
let acwModels = new Map<string, number>();
let acwGlobal = 0;
function loadCompactSettings() {
  let mt = 0;
  try {
    mt = statSync(CLAUDE_SETTINGS_FILE).mtimeMs;
  } catch {
    mt = 0; // no settings file: nothing set
  }
  if (mt === acwSeen) return;
  acwSeen = mt;
  acwModels = new Map();
  acwGlobal = 0;
  if (!mt) return;
  try {
    const j: any = JSON.parse(readFileSync(CLAUDE_SETTINGS_FILE, "utf8"));
    for (const [k, v] of Object.entries(j?.modelSettings ?? {})) {
      const n = acwNum((v as any)?.autoCompactWindow);
      if (n) acwModels.set(acwKey(k), n);
    }
    acwGlobal = acwNum(j?.autoCompactWindow) || acwNum(j?.env?.CLAUDE_CODE_AUTO_COMPACT_WINDOW);
  } catch {
    acwSeen = -1; // mid-write / unreadable: try again on the next request
  }
}
/** the auto-compact window Claude Code uses for this request's model (0 = none set); `names` = the spellings to try */
export function compactWindowFor(...names: string[]): number {
  loadCompactSettings();
  for (const n of names) {
    const v = acwModels.get(acwKey(n));
    if (v) return v;
  }
  return acwGlobal;
}

/* GET /v1/context: the live context view for the plugins (the statusline plugin in
 * ccfg's marketplace preview reads it every step). One slot: what the last real /v1/messages
 * request left in the model's window — recorded the moment the request is understood (its
 * binding, the real capped window, the scale its Claude-scale figures ride on, the router's
 * own estimate of what it will send), and when it ends the provider's actual figures join
 * the same record. While the request is in flight only the estimate is there; when it ends,
 * the real ones. The figures here ride the provider's own units — real tokens, not the ones
 * Claude Code sees through the scale — and `incoming` is kept beside the resolved name so a
 * caller can match the record to its own step the way the log tags are matched.
 * Concurrent requests (a background haiku call landing inside a main step) overwrite the
 * slot: best effort, the callers check `incoming` before they trust the fill. */
export interface ServedRec {
  seq: number; // total arrival order (Date.now() can tie on the ms)
  at: number; // epoch of its arrival
  incoming: string; // the model name Claude Code sent it as
  provider: string;
  model: string; // what the name resolved to
  window: number; // capped real window (0 = never resolved one)
  k: number; // the scale actually applied to Claude's figures (1 = Scale usage off)
  est: number; // what it is estimated to send (real units, riding the learned tokenizer factor)
  estRaw: number; // the same before the factor - kept for learning it (not exposed by /v1/context)
  in: number; // provider's actual input tokens (0 = not reported, or still in flight)
  out: number;
  done: boolean; // the request ended and its figures landed
}
let served: ServedRec | null = null;
let seqN = 0;

/* Learned chars→tokens factor per model. The body estimate (stringify length / 4) rides a
 * different tokenizer than the provider actually pays, and the gap is not a constant: a
 * history full of escaped-JSON tool payloads inflates the char count far more than it
 * inflates real tokens, so publishing the raw estimate made the in-flight figures disagree
 * with the provider's done ones by up to 2x — and every consumer (the log, /v1/context,
 * count_tokens, the plugins that snap to them) swung between the two at every snap.
 * Each completed request teaches its ratio (the provider's real input over the estimate it
 * actually rode — corrected or not, the EMA stays self-consistent), clamped and smoothed,
 * and every later estimate for that model rides the factor. Persisted to tok-factors.json
 * (atomic .tmp → rename like the other data files) so a restart wakes with what was learned,
 * but writes are throttled: one learning lands per completed request, and saving each of
 * them would rewrite the file every step for a figure worth 0.1% — 30 s between writes
 * keeps it off the request path entirely. */
const tokFactors = new Map<string, number>();
try {
  const j: any = JSON.parse(readFileSync(FACTORS_FILE, "utf8"));
  if (j && typeof j === "object")
    for (const [k, v] of Object.entries(j)) {
      const n = Number(v);
      if (k && Number.isFinite(n) && n > 0) tokFactors.set(k, n);
    }
} catch {}
let facSaved = 0;
function saveFactors() {
  const now = Date.now();
  if (now - facSaved < 30_000) return;
  try {
    // no mode 0600 here (Windows chmod is a no-op anyway): the file holds tokenizer ratios, not secrets
    writeFileSync(FACTORS_FILE + ".tmp", JSON.stringify(Object.fromEntries(tokFactors), null, 2) + "\n");
    renameSync(FACTORS_FILE + ".tmp", FACTORS_FILE);
    facSaved = now;
  } catch {}
}
export const factorFor = (pId: string, model: string) => tokFactors.get(`${pId},${ctxKey(model)}`) ?? 1;
function learnFactor(pId: string, model: string, estUsed: number, realIn: number) {
  if (!(estUsed > 100) || !(realIn > 0)) return;
  const key = `${pId},${ctxKey(model)}`;
  // floor 0.02, not 0.2: a history heavy with escaped-JSON / base64 payload really costs ~0.13 tokens per
  // chars/4, and a floor above that pinned the factor at 0.2 - every in-flight estimate then read ~50% over
  // the provider's figure (294k of a 200k window while the provider counted 194k)
  const obs = Math.min(5, Math.max(0.02, realIn / estUsed));
  tokFactors.set(key, obs * 0.7 + (tokFactors.get(key) ?? 1) * 0.3);
  saveFactors();
}

/** the request is understood and about to go upstream (the handler calls this): the slot
 * becomes its record; `window`/`k` are what the Claude-scale figures ride on (0/1 when
 * Scale usage is off) — the view keeps the real window known so far regardless, and
 * returns the record's own handle so the request can close itself even once replaced */
export function noteArrival(
  cfg: RouterConfig,
  p: RouterProvider,
  incoming: string,
  model: string,
  window: number,
  k: number,
  estRaw: number,
  est: number,
): ServedRec {
  const known = cfg.scaleUsage ? window : capWindow(knownContext(p, model), cfg);
  served = {
    seq: ++seqN,
    at: Date.now(),
    incoming,
    provider: p.id,
    model,
    window: known,
    k: cfg.scaleUsage ? k : 1,
    est,
    estRaw,
    in: 0,
    out: 0,
    done: false,
  };
  return served;
}

/** its actual token figures, as the request ends (0 in = the provider did not report);
 * they land on the record the arrival returned — the exact handle, so a record replaced
 * in the slot (or sharing the model name with the live one) still closes itself honestly */
export function noteCompletion(rec: ServedRec, inTokens: number, outTokens: number) {
  learnFactor(rec.provider, rec.model, rec.estRaw, inTokens); // the done figures calibrate the estimate of the next one
  rec.in = inTokens;
  rec.out = outTokens;
  rec.done = true;
}

export function contextView() {
  return served;
}
