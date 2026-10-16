/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { rand } from "../system/util";
import type { AnyObj } from "../system/types";
import { scaleTok } from "../network/context";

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

export function convertResponse(r: AnyObj, model: string, k: number): AnyObj {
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
