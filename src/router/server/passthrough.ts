/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/router/server/passthrough.ts (mixed mode: Claude requests go to Anthropic untouched)

 * With ANTHROPIC_BASE_URL on the router and no key in settings.json, Claude Code still sends its own
 * subscription login (Authorization: Bearer + the oauth beta header) to the router. For a Claude model
 * the router is then a plain pipe: the request body and every header go to Anthropic as they came
 * (only the router's own x-ccfg-token is dropped), the answer - status, rate-limit headers, SSE
 * stream - comes back as it is. Nothing is rewritten, converted, scaled or filtered, and no header
 * (the login token above all) is ever logged or stored. */

import { log } from "../system/logging";
import type { RouterConfig } from "../system/types";

const SKIP_REQ = new Set(["host", "content-length", "connection", "keep-alive", "transfer-encoding", "upgrade", "accept-encoding", "x-ccfg-token"]);
// fetch() decodes the body, so the upstream's encoding/length headers no longer describe it
const SKIP_RES = new Set(["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"]);

export const anthropicBase = (cfg: Pick<RouterConfig, "anthropicUrl">) =>
  (cfg.anthropicUrl?.trim() || "https://api.anthropic.com").replace(/\/+$/, "");

export async function forwardToAnthropic(
  req: Request,
  cfg: RouterConfig,
  path: string,
  search: string,
  body: BodyInit | undefined,
  tag: string,
): Promise<Response> {
  const headers = new Headers();
  req.headers.forEach((v, k) => {
    if (!SKIP_REQ.has(k.toLowerCase())) headers.set(k, v);
  });
  const ac = new AbortController();
  req.signal.addEventListener("abort", () => ac.abort());
  const t0 = Date.now();
  let up: Response;
  try {
    up = await fetch(anthropicBase(cfg) + path + search, { method: req.method, headers, body, signal: ac.signal });
  } catch (e) {
    const message = `Anthropic unreachable: ${(e as Error).message}`;
    log(`${tag} ✗ ${message}`);
    return Response.json({ type: "error", error: { type: "api_error", message } }, { status: 502 });
  }
  const out = new Headers();
  up.headers.forEach((v, k) => {
    if (!SKIP_RES.has(k.toLowerCase())) out.set(k, v);
  });
  log(`${tag} (passthrough) ${up.status} in ${Date.now() - t0}ms`);
  return new Response(up.body, { status: up.status, statusText: up.statusText, headers: out });
}
