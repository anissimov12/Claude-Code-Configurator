/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { loadRouter, saveRouter } from "../system/config";
import type { RouterConfig, RouterProvider } from "../system/types";

/** the window Claude Code assumes for every model name it does not know */
export const NATIVE_WINDOW = 200_000;
/** the window Claude Code assumes for a model name ending in [1m] */
export const NATIVE_WINDOW_1M = 1_000_000;

/**
 * The window Claude Code believes the requested model has. With [1m] it assumes 1M. The suffix
 * may arrive in the model name or be stripped client-side and replaced by the context-1m beta
 * header, so both are checked.
 *
 * ccfg can correct that assumption: CLAUDE_CODE_MAX_CONTEXT_TOKENS in settings.json (written by
 * the TUI, remembered here as declaredWindow) is the window Claude Code assumes for an ID it does
 * not recognize. An unknown ID carrying [1m] is sized as 1M and the variable is ignored, unless
 * CLAUDE_CODE_DISABLE_1M_CONTEXT is set too (remembered as declared1mHold) - then the ID is sized
 * like the same spelling without the suffix, i.e. the declared window again.
 */
export type NativeCfg = Pick<RouterConfig, "declaredWindow" | "declared1mHold">;

export const is1mTagged = (incoming: string, req: Request) =>
  /\[1m\]\s*$/i.test(incoming) || /context-1m/i.test(req.headers.get("anthropic-beta") ?? "");

export function nativeFor(incoming: string, req: Request, cfg?: NativeCfg): number {
  const declared = cfg?.declaredWindow ?? 0;
  const tagged = is1mTagged(incoming, req);
  if (declared >= 1024 && (!tagged || cfg?.declared1mHold)) return declared;
  return tagged ? NATIVE_WINDOW_1M : NATIVE_WINDOW;
}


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

/** every model the provider offers; empty when it does not answer /models */
export async function fetchModelList(p: RouterProvider): Promise<string[]> {
  const base = modelsEndpoint(p);
  if (!base) return [];
  const headers: Record<string, string> = {};
  if (p.apiKey) headers.authorization = `Bearer ${p.apiKey}`;
  try {
    const r = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return [];
    const items = modelItems(await r.json());
    const out: string[] = [];
    for (const m of items) {
      const id = modelItemId(m);
      if (id && !out.includes(id)) out.push(id);
    }
    return out;
  } catch {
    return [];
  }
}

/** Asks the provider for the model's context window. 0 = it does not say. */
export async function fetchContextWindow(p: RouterProvider, model: string): Promise<number> {
  const base = modelsEndpoint(p);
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

  const list: any = await get(`${base}/models`);
  const items: any[] = modelItems(list);
  const hit = items.find((m) =>
    [m?.id, m?.name, m?.model].some((x) => x === model || x === `models/${model}`),
  );
  let n = pickNumber(hit);
  if (n) return n;
  n = pickNumber(await get(`${base}/models/${encodeURI(model)}`));
  if (n) return n;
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
 * Persists a freshly probed window into provider.probed (router.json), so the TUI and
 * /v1/models can show "{provider} · {context}" even when the user never typed a manual value.
 * A manual contexts row always wins (manualContext), so this only fills in probes.
 */
export function rememberProbe(p: RouterProvider, model: string, n: number) {
  if (!n || n < 1024) return;
  if (manualContext(p, model) > 0) return; // manual wins: no reason to store the probe
  if (p.probed?.[model] === String(n)) return; // already stored
  try {
    const cfg = saveProbed(p.id, model, n);
    if (cfg) p.probed = cfg.providers.find((x) => x.id === p.id)?.probed ?? p.probed;
  } catch {}
}

// re-reads router.json, stores the probe on the provider and saves it back (atomic)
function saveProbed(id: string, model: string, n: number): RouterConfig | null {
  const cfg = loadRouter();
  const p = cfg.providers.find((x) => x.id === id);
  if (!p) return null;
  if (manualContext(p, model) > 0 || p.probed?.[model] === String(n)) return cfg;
  p.probed = { ...(p.probed ?? {}), [model]: String(n) };
  saveRouter(cfg);
  return cfg;
}

/**
 * Claude Code sizes its context meter and auto-compact against a window it cannot be told
 * per request (it assumes NATIVE_WINDOW for unknown models). Reporting usage relative to the
 * real window makes both land at the right moment for every model, with no restart.
 */
/** the global hard cap wins over whatever the model reports (and fills in when it reports nothing) */
export const capWindow = (w: number, cfg: Pick<RouterConfig, "maxContext">) =>
  cfg.maxContext > 0 ? (w > 0 ? Math.min(w, cfg.maxContext) : cfg.maxContext) : w;
export const scaleFor = (window: number, native = NATIVE_WINDOW) => (window > 0 ? native / window : 1);
export const scaleTok = (n: number, k: number) => (k === 1 || n <= 0 ? n : Math.max(1, Math.round(n * k)));
