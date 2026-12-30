/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { rand } from "../system/util";
import type { AnyObj } from "../system/types";
import { scaleTok } from "../network/context";

/* The provider's own token figures, the way the OpenAI-compatible API carries them. A provider that
 * does not answer usage at all gives nothing here, and then the caller falls back to the estimate of
 * what it sent (0 is not an answer - Claude Code would read it as an empty context). */
export const promptTokens = (u: AnyObj | undefined) => Math.max(0, Number(u?.prompt_tokens) || 0);
export const completionTokens = (u: AnyObj | undefined) => Math.max(0, Number(u?.completion_tokens) || 0);

/* MARK: OpenAI -> Anthropic
*/

export const mapStop = (finish: string | null | undefined, anyTool: boolean) =>
  finish === "length" ? "max_tokens" : anyTool ? "tool_use" : "end_turn";

export function safeJson(s: any): AnyObj {
  if (s && typeof s === "object") return s;
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
}

export function convertResponse(r: AnyObj, model: string, k: number, estIn = 0): AnyObj {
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
  // the provider's figures when it gave them, the estimate of what was sent when it did not:
  // reporting 0 would tell Claude Code the context is empty (no meter, no auto-compact)
  const inTok = promptTokens(r.usage) || estIn;
  const outTok = completionTokens(r.usage);
  return {
    id: `msg_${rand()}`,
    type: "message",
    role: "assistant",
    model,
    content,
    stop_reason: mapStop(ch.finish_reason, content.some((b) => b.type === "tool_use")),
    stop_sequence: null,
    usage: {
      input_tokens: scaleTok(inTok, k),
      output_tokens: scaleTok(outTok, k),
    },
  };
}
