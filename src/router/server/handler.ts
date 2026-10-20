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
import { getLastProvider, modelNames, resolveModel, setLastProvider } from "../network/models";
import { capWindow, contextFor, knownContext, manualContext, nativeFor, scaleFor, scaleTok } from "../network/context";
import { buildUpstream } from "../convert/request";
import { convertResponse } from "../convert/response";
import { streamResponse, synthesizeStream } from "../convert/stream";
import { handleWebSearch, isWebSearchRequest } from "../websearch";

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

export function upstreamEndpoint(p: RouterProvider): string {
  const base = p.baseUrl.trim().replace(/\/+$/, "");
  return /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`;
}

export async function handleMessages(req: Request, cfg: RouterConfig): Promise<Response> {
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

  const target = resolveModel(cfg, incoming, getLastProvider());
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
  const toolFilter = applyToolFilter(body, cfg.disabledTools, cfg.ignoreMcp);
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
    const t = cfg.scaleUsage ? resolveModel(cfg, str(body.model), getLastProvider()) : null;
    if (t) k = scaleFor(capWindow(await contextFor(t.provider, t.model), cfg), nativeFor(str(body.model), req));
    if (cfg.logSystemPrompts) logSystemPrompt(body, "COUNT_TOKENS", str(body.model) || "(none)");
    const estimate = estimateTokens(applyToolFilter(body, cfg.disabledTools, cfg.ignoreMcp).body);
    const reported = scaleTok(estimate, k);
    const window = t ? capWindow(await contextFor(t.provider, t.model), cfg) : 0;
    const realPct = window > 0 ? `${(estimate / window * 100).toFixed(2)}%` : "n/a";
    log(`${str(body.model) || "(none)"} COUNT_TOKENS | claude_code_input_estimate=${reported} | provider_input_estimate=${estimate} | provider_context_window=${window || "unknown"} | estimated_provider_context_used=${realPct} | source=router_estimate_not_provider_tokenizer`);
    return Response.json({ input_tokens: reported });
  }

  if (req.method === "POST" && path === "/v1/messages") return handleMessages(req, cfg);

  return errorResponse(404, `Unknown route: ${req.method} ${path}`);
}
