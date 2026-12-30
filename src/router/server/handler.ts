/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { statSync } from "node:fs";
import { APP_ID, CFG_FILE } from "../system/paths";
import { log, logSystemPrompt } from "../system/logging";
import { loadRouter } from "../system/config";
import { str } from "../system/util";
import type { AnyObj, RouterConfig, RouterProvider } from "../system/types";
import { parseTools, isServerSearchTool } from "../tools/parse";
import { recordTools } from "../tools/catalog";
import { applyToolFilter } from "../tools/filter";
import { ANTHROPIC_ACTIVE, getLastProvider, isPassthrough, modelNames, resolveModel, setLastProvider } from "../network/models";
import { forwardToAnthropic } from "./passthrough";
import { capWindow, compactWindowFor, contextFor, contextView, factorFor, knownContext, manualContext, nativeFor, noteArrival, noteCompletion, scaleFor, scaleTok, type ServedRec } from "../network/context";
import { desktopError, desktopTarget } from "../network/desktop";
import { providerHeaders } from "../network/upstream";
import { byModel, routeBudget, routeEffort } from "../convert/effort";
import { buildUpstream, systemText, upstreamMax } from "../convert/request";
import { completionTokens, convertResponse, promptTokens } from "../convert/response";
import { streamResponse, synthesizeStream } from "../convert/stream";
import { handleWebSearch, isWebSearchRequest } from "../websearch";
import { applySystemPrompt, recordSystemPrompt } from "../systemprompt";

export const errType = (s: number) =>
  s === 400 ? "invalid_request_error"
  : s === 401 ? "authentication_error"
  : s === 403 ? "permission_error"
  : s === 404 ? "not_found_error"
  : s === 413 ? "request_too_large"
  : s === 429 ? "rate_limit_error"
  : s === 529 ? "overloaded_error"
  : "api_error";

export const errorResponse = (status: number, message: string) =>
  Response.json({ type: "error", error: { type: errType(status), message } }, { status });

export function extractError(text: string): string {
  try {
    const j = JSON.parse(text);
    const e = j.error ?? j;
    return String(e?.message ?? (typeof e === "string" ? e : JSON.stringify(e))).slice(0, 600);
  } catch {
    return text.slice(0, 600) || "empty response";
  }
}

export const estimateTokens = (body: AnyObj) =>
  Math.ceil(JSON.stringify([body.system ?? "", body.messages ?? [], body.tools ?? []]).length / 4);

/**
 * An errorResponse that also lands in router.log: a refusal that never reached a provider used
 * to leave no trace, so a broken client (Claude Desktop with a stale fake ID, a wrong token)
 * looked like "the router just does not answer". Consecutive identical refusals are logged once
 * - a client polling every second must not bury the log.
 */
let lastRefused = "";
let dupV1Logged = false; // see the /v1/v1 normalization in handleRequest
export function refuse(status: number, message: string): Response {
  if (message !== lastRefused) {
    lastRefused = message;
    log(`REFUSED ${status} | ${message}`);
  }
  return errorResponse(status, message);
}

export function upstreamEndpoint(p: RouterProvider): string {
  const base = p.baseUrl.trim().replace(/\/+$/, "");
  return /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`;
}

/**
 * Where a request goes. A fake "claude-<hash>" ID of the Claude Desktop Router wins over the
 * normal addressing: it stands for one exact provider/model pair. Such a request does not change
 * the active provider - the Desktop client and Claude Code are two clients, and the model the
 * Desktop user picked must not move the provider of Claude Code's alias calls.
 */
export function resolveTarget(
  cfg: RouterConfig,
  incoming: string,
  prefer = "",
): { provider: RouterProvider; model: string; explicit: boolean } | { error: string } | null {
  const dt = desktopTarget(cfg, incoming);
  if (dt) {
    if (!dt.ok) return { error: desktopError(dt) };
    return { provider: dt.provider, model: dt.model, explicit: false };
  }
  return resolveModel(cfg, incoming, prefer);
}

export async function handleMessages(req: Request, cfg: RouterConfig, search = ""): Promise<Response> {
  const text = await req.text();
  let body: AnyObj;
  try {
    body = JSON.parse(text);
  } catch {
    return errorResponse(400, "Invalid JSON body");
  }

  const incoming = str(body.model);

  // Mixed mode: a real Claude model goes to Anthropic as it came (the user's own login rides in the
  // request) - before the WebSearch hook, which would answer Claude's own web_search locally. A main
  // Claude request becomes "the model chosen last", so the background haiku calls follow it.
  const mainThread = Array.isArray(body.tools) && body.tools.length > 0; // a background haiku call has no tools
  if (isPassthrough(cfg, incoming, getLastProvider(), mainThread)) {
    if (!/haiku/i.test(incoming) || mainThread) setLastProvider(ANTHROPIC_ACTIVE);
    return forwardToAnthropic(req, cfg, "/v1/messages", search, text, `${incoming || "(none)"} -> anthropic`);
  }

  // WebSearch hook: the nested web_search call never reaches the LLM provider,
  // a search provider answers it in the Anthropic server-tool format
  if (cfg.webSearch.enabled && isWebSearchRequest(body)) {
    const ac = new AbortController();
    req.signal.addEventListener("abort", () => ac.abort());
    return handleWebSearch(body, incoming, cfg.webSearch, ac.signal, log);
  }

  const target = resolveTarget(cfg, incoming, getLastProvider());
  if (target && "error" in target) return refuse(400, target.error);
  if (!target) return refuse(400, "Router has no providers - add one in ccfg");
  const { provider, model } = target;
  if (!provider.baseUrl) return refuse(400, `Provider "${provider.name}" has no Base URL`);
  if (!model) return refuse(400, `Provider "${provider.name}" has no models configured`);

  // the provider follows the chosen model; background (alias) calls stay with it
  if (target.explicit) setLastProvider(provider.id);

  const rawWindow = cfg.scaleUsage ? await contextFor(provider, model) : 0;
  const window = cfg.scaleUsage ? capWindow(rawWindow, cfg) : 0;
  const native = nativeFor(incoming, req);
  // Claude Code's per-model /autocompact window: it caps the point it compacts at, in the units we report
  const compact = cfg.scaleUsage ? compactWindowFor(incoming, `${provider.id},${model}`) : 0;
  const k = scaleFor(window, native, compact);
  const ctxSrc =
    cfg.maxContext > 0 && window === cfg.maxContext && rawWindow !== window
      ? `capped by maxContext=${cfg.maxContext}, model=${rawWindow || "unknown"}`
      : manualContext(provider, model) > 0
        ? "manual"
        : "provider";

  /* the System Prompt hook: what Claude Code sent is recorded for the editor, then our prompt
   * replaces it (the record happens even when the hook is on - the original is what the editor
   * should be able to start from, and the replacement is what the log and the provider see) */
  const sp = cfg.systemPrompt;
  // only the main thread's prompt: the background calls (titles, summaries: no tools) carry small prompts of their own
  if (mainThread) recordSystemPrompt(systemText(body.system));
  const spTag = ` | system=${sp.enabled ? `${sp.useLean ? "lean" : "custom"}` : "claude_code"}`;
  const sent = applySystemPrompt(body, sp);
  if (sent.replaced) {
    const origChars = systemText(body.system).length;
    log(
      `${incoming || "(none)"} SYSTEMPROMPT${spTag} | replaced=${origChars} chars -> sent=${sent.sentChars} chars | est_tokens=${Math.ceil(sent.sentChars / 4)}`,
    );
  }

  // Reasoning Effort Router: the /effort Claude Code asked for, landed on this model's own ladder
  const eff = cfg.effortRouting ? routeEffort(body, byModel(provider.efforts, model)) : null;
  // ...and the thinking-block limit (the model's override, else Claude Code's budget_tokens) under the output cap
  const bud = cfg.effortRouting ? routeBudget(body, byModel(provider.thinking, model), upstreamMax(body, provider)) : null;
  const effTag = eff
    ? ` | effort=${eff.thinkingOff ? "thinking off" : (eff.asked ?? "none in request")}${eff.sent ? ` -> ${eff.sent}` : " (not sent)"}` +
      (bud ? ` | think_budget=${bud.tokens} (${bud.param})` : "")
    : "";
  const tag = `${incoming || "(none)"} -> ${provider.id},${model}${window ? ` [ctx ${window} ${ctxSrc}]` : ""}${spTag}${effTag}`;
  if (cfg.logSystemPrompts) logSystemPrompt(sent.body, "MESSAGES", tag); // always the full, unfiltered request
  recordTools(parseTools(sent.body.tools));
  const toolFilter = applyToolFilter(sent.body, cfg.disabledTools, cfg.ignoreMcp);
  body = toolFilter.body;
  // the /v1/context slot: the request's binding and the fill its filtered body will
  // carry, stamped before it goes upstream so a plugins' GET during a long step
  // already sees this step's request. The estimate rides the model's learned
  // chars→tokens factor: raw chars/4 disagrees with what the provider pays by up to
  // 2x (it swings with how much escaped-JSON payload the history holds), and the
  // un-calibrated figure made every consumer (this log, /v1/context, the plugins
  // snapping to it) jump between the in-flight estimate and the done provider usage.
  const estRaw = estimateTokens(body);
  const tkFactor = factorFor(provider.id, model);
  const estIn = Math.round(estRaw * tkFactor);
  const rec = noteArrival(cfg, provider, incoming, model, window, k, estRaw, estIn);
  const t0 = Date.now();
  const ac = new AbortController();
  req.signal.addEventListener("abort", () => ac.abort());

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (provider.apiKey) headers.authorization = `Bearer ${provider.apiKey}`;
  if (body.stream) headers.accept = "text/event-stream";
  try {
    Object.assign(headers, providerHeaders(provider, req.headers, body));
  } catch (e) {
    return refuse(400, (e as Error).message);
  }

  let up: Response;
  try {
    up = await fetch(upstreamEndpoint(provider), {
      method: "POST",
      headers,
      body: JSON.stringify(buildUpstream(body, provider, model, eff?.sent ?? null, bud)),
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

  const initialClaudeEstimate = scaleTok(estIn, k);
  const initialPct = window > 0 ? `${(estIn / window * 100).toFixed(2)}%` : "n/a";
  log(`${tag}${body.stream ? " (stream)" : ""} ${up.status} in ${Date.now() - t0}ms | context_estimate_calibrated=${estIn} | chars_div4=${estRaw} | estimate_factor=${tkFactor.toFixed(3)} | claude_code_input_estimate=${initialClaudeEstimate} | provider_context_window=${window || "unknown"} | estimated_provider_context_used=${initialPct} | scale=${k.toFixed(6)}${compact > 0 && compact < native ? ` | claude_autocompact_window=${compact}` : ""} | tools_sent=${toolFilter.kept}/${toolFilter.total}`);

  /** one answer, two shapes: the provider's own token figures when it gave them, the estimate of
   * what was sent when it gave none (a report of 0 reads as an empty context to Claude Code) */
  const usageOf = (raw: AnyObj) => ({ in: promptTokens(raw.usage), out: completionTokens(raw.usage) });
  const answerLog = (u: { in: number; out: number }) => {
    const realPct = window > 0 && u.in > 0 ? `${(u.in / window * 100).toFixed(2)}%` : "n/a";
    log(`${tag} TOKEN_CONTEXT | claude_code_input_tokens=${scaleTok(u.in || estIn, k)} | provider_actual_input_tokens=${u.in || "n/a"} | provider_context_window=${window || "unknown"} | provider_context_used=${realPct} | scale=${k.toFixed(6)} | provider_output_tokens=${u.out || "n/a"} | claude_code_output_tokens=${u.out ? scaleTok(u.out, k) : "n/a"} | input_source=${u.in ? "provider_usage" : "estimate_chars_div4"}`);
  };

  if (!body.stream) {
    const raw = await up.json();
    const u = usageOf(raw);
    answerLog(u);
    noteCompletion(rec, u.in, u.out);
    return Response.json(convertResponse(raw, incoming, k, estIn));
  }
  if (!(up.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const raw = await up.json();
    const u = usageOf(raw);
    answerLog(u);
    noteCompletion(rec, u.in, u.out);
    return synthesizeStream(raw, incoming, estIn, k);
  }
  return streamResponse(up, rec, incoming, ac, estIn, tag, k, window);
}

let cache: { mtime: number; cfg: RouterConfig } | null = null;
/** hot reload: provider edits in the configurator apply to the very next request */
export function currentConfig(): RouterConfig {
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
  let path = url.pathname.replace(/\/+$/, "") || "/";
  /* Claude Code Desktop appends "/v1/messages" to its Gateway base URL itself. Writing the base
   * URL as "http://127.0.0.1:3456/v1" therefore lands the request on /v1/v1/messages, and the
   * answer - any 404 - is what the app reports as "the selected model may not exist". Accepted
   * (logged once) instead of refused: the URL is the one thing the setup makes the user type. */
  while (/^\/v1\/v1(\/|$)/i.test(path)) {
    if (!dupV1Logged) {
      dupV1Logged = true;
      log(`path ${path} - the Gateway base URL must not end with /v1`);
    }
    path = path.slice(3);
  }

  if (req.method === "GET" && path === "/health")
    return Response.json({ ok: true, app: APP_ID, port: cfg.port, pid: process.pid });

  const given =
    req.headers.get("x-api-key") ??
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    "";
  // The router's key: the usual x-api-key / Bearer, or - in mixed mode, where the Authorization
  // header carries the user's own Claude login - the x-ccfg-token header Claude Code adds to every request.
  // a wrong key used to be invisible in the log: Claude Desktop with a mistyped gateway key
  // just "did not work". The path rides along - it says which client and which route knocked.
  if (given !== cfg.token && req.headers.get("x-ccfg-token") !== cfg.token)
    return refuse(
      401,
      /^sk-ant-/i.test(given)
        ? `Claude login without the router header (${req.method} ${path}) - turn the router off and on in ccfg`
        : `Invalid router token (${req.method} ${path})`,
    );

  if (req.method === "POST" && path === "/__shutdown") {
    setTimeout(() => process.exit(0), 100);
    return Response.json({ ok: true });
  }

  if (req.method === "GET" && path === "/v1/models") {
    const ids = new Map<string, number>();
    for (const p of cfg.providers)
      for (const m of modelNames(p)) ids.set(`${p.id},${m}`, capWindow(knownContext(p, m), cfg));
    // the fake IDs of the Claude Desktop Router: Claude Code Desktop only knows "claude-..."
    // names. The IDs a row carried before its pair was edited are listed too - Desktop keeps
    // them in its model list, and GET /v1/models is where it refreshes that list.
    if (cfg.desktop.enabled)
      for (const a of cfg.desktop.aliases) {
        const p = cfg.providers.find((x) => x.id === a.provider);
        if (!p) continue;
        for (const id of [a.id, ...(a.ids ?? [])])
          ids.set(id, capWindow(knownContext(p, a.model), cfg));
      }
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

  if (req.method === "GET" && path === "/v1/context") {
    // the live context view for plugins (the statusline plugin polls it each
    // turn step): the last real /v1/messages request that reached this router, with
    // its binding, the REAL capped window the model has (never the 200k/1M Claude
    // Code assumes), and the fill in REAL units - the router's estimate of what that
    // request sends while it is in flight, the provider's actual figures once it
    // ended. served = null before the first one.
    const v = contextView();
    if (!v) return Response.json({ ok: true, served: null });
    return Response.json({
      ok: true,
      served: {
        at: v.at, // epoch of its arrival
        seq: v.seq, // total arrival order: Date.now() can tie on the ms
        incoming: v.incoming, // the model name Claude Code sent it as
        provider: v.provider,
        model: v.model, // what that name resolved to
        window: v.window, // real capped window (0 = never resolved one)
        scale: v.k, // what the Claude-scale figures ride on
        estimate: v.est, // what it is estimated to send (real units, riding the model's learned tokenizer factor)
        estimate_raw: v.estRaw, // the same before the factor - a plugin can calibrate its own char estimates against it
        usage: v.done && (v.in || v.out) ? { input_tokens: v.in, output_tokens: v.out } : null,
        done: v.done,
      },
    });
  }

  if (req.method === "POST" && path === "/v1/messages/count_tokens") {
    const rawBody = await req.text();
    let body: AnyObj;
    try {
      const parsed = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid body");
      body = parsed;
    } catch {
      return errorResponse(400, "Invalid JSON body");
    }
    // a Claude model in mixed mode is counted by Anthropic itself
    if (isPassthrough(cfg, str(body.model), getLastProvider(), Array.isArray(body.tools) && body.tools.length > 0))
      return forwardToAnthropic(req, cfg, path, url.search, rawBody, `${str(body.model) || "(none)"} COUNT_TOKENS -> anthropic`);
    let k = 1;
    const t = resolveTarget(cfg, str(body.model), getLastProvider());
    if (!t) return refuse(400, "Router has no providers - add one in ccfg");
    if ("error" in t) return refuse(400, t.error);
    if (cfg.scaleUsage && t && "provider" in t)
      k = scaleFor(
        capWindow(await contextFor(t.provider, t.model), cfg),
        nativeFor(str(body.model), req),
        compactWindowFor(str(body.model), `${t.provider.id},${t.model}`),
      );
    // estimate against the prompt the hook would actually send, so the number matches the next request
    const sent = applySystemPrompt(body, cfg.systemPrompt);
    if (cfg.logSystemPrompts) logSystemPrompt(sent.body, "COUNT_TOKENS", str(body.model) || "(none)");
    const estRaw = estimateTokens(applyToolFilter(sent.body, cfg.disabledTools, cfg.ignoreMcp).body);
    // the same learned chars→tokens factor the next real request will ride, so the
    // number Claude Code gets here matches the input_tokens it gets with that request
    const estimate = t && "provider" in t ? Math.round(estRaw * factorFor(t.provider.id, t.model)) : estRaw;
    const reported = scaleTok(estimate, k);
    const window = cfg.scaleUsage && t && "provider" in t ? capWindow(await contextFor(t.provider, t.model), cfg) : 0;
    const realPct = window > 0 ? `${(estimate / window * 100).toFixed(2)}%` : "n/a";
    log(`${str(body.model) || "(none)"} COUNT_TOKENS | claude_code_input_estimate=${reported} | provider_input_estimate=${estimate} | provider_context_window=${window || "unknown"} | estimated_provider_context_used=${realPct} | source=router_estimate_not_provider_tokenizer`);
    return Response.json({ input_tokens: reported });
  }

  if (req.method === "POST" && path === "/v1/messages") return handleMessages(req, cfg, url.search);

  // Mixed mode: any other Anthropic API route Claude Code uses with its base URL is the user's own
  // call - it goes to Anthropic as it is (the router's x-ccfg-token above is what let it in)
  if (cfg.claudePassthrough && /^\/(v1|api)\//.test(path)) {
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
    return forwardToAnthropic(req, cfg, path, url.search, body, `${req.method} ${path} -> anthropic`);
  }

  return refuse(404, `Unknown route: ${req.method} ${path}`);
}
