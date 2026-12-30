/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/router/network/upstream.ts (request headers a provider asks of its clients) */

import { createHash } from "node:crypto";
import type { AnyObj, RouterProvider } from "../system/types";

export const FALLBACK_USER_AGENT = "claude-cli/2.1.341 (external, cli)";

const SESSION_HEADERS = [
  "x-opencode-session",
  "x-claude-code-session-id",
  "x-session-id",
  "x-claude-remote-session-id",
  "thread-id",
  "conversation-id",
];

const bodySessionId = (body: AnyObj): string => {
  const candidates = [
    body.session_id,
    body.sessionId,
    body.conversation_id,
    body.conversationId,
    body.metadata?.session_id,
    body.metadata?.sessionId,
    body.metadata?.conversation_id,
    body.metadata?.conversationId,
  ];
  for (const value of candidates)
    if (typeof value === "string" && value.trim()) return value.trim();
  return "";
};

export function conversationId(headers: Headers, body: AnyObj): string | null {
  for (const h of SESSION_HEADERS) {
    const v = headers.get(h)?.trim();
    if (v) return v;
  }
  return bodySessionId(body) || null;
}

export function providerHeaders(p: RouterProvider, incoming: Headers, body: AnyObj): Record<string, string> {
  if (p.kind === "opencode-go") {
    const session = conversationId(incoming, body);
    if (!session)
      throw new Error("OpenCode Go requires a stable session ID in x-opencode-session or a session field in the request body");
    return {
      "user-agent": incoming.get("user-agent")?.trim() || FALLBACK_USER_AGENT,
      "x-opencode-session": session,
    };
  }
  return {};
}

/** Catalog/context probes are not a conversation. Give them their own stable, provider-scoped ID. */
export function probeHeaders(p: RouterProvider): Record<string, string> {
  if (p.kind !== "opencode-go") return {};
  const id = createHash("sha256").update(`ccfg-probe:${p.id}`).digest("hex").slice(0, 32);
  return {
    "user-agent": FALLBACK_USER_AGENT,
    "x-opencode-session": `ccfg-probe-${id}`,
  };
}
