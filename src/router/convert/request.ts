/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import type { AnyObj, RouterProvider } from "../system/types";
import { byModel, setPath, type BudgetRoute } from "./effort";

export function systemText(sys: any): string {
  if (typeof sys === "string") return sys;
  if (Array.isArray(sys))
    return sys.map((b) => (b?.type === "text" ? b.text : "")).filter(Boolean).join("\n\n");
  return "";
}

export function imagePart(b: AnyObj): AnyObj {
  const s = b.source ?? {};
  const url = s.type === "base64" ? `data:${s.media_type};base64,${s.data}` : s.url;
  return { type: "image_url", image_url: { url } };
}

export function toolResultText(c: any): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c))
    return c
      .map((b) => (b?.type === "text" ? b.text : b?.type === "image" ? "[image attached below]" : ""))
      .filter(Boolean)
      .join("\n");
  return c == null ? "" : JSON.stringify(c);
}

export function convertMessages(system: string, msgs: AnyObj[]): AnyObj[] {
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
export function cleanSchema(s: any): any {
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

export const isOpenAI = (p: RouterProvider) => /^https?:\/\/api\.openai\.com/i.test(p.baseUrl.trim());

/** the output cap that goes upstream: Claude Code's max_tokens under the provider's own cap (0 = none) */
export function upstreamMax(body: AnyObj, p: RouterProvider): number {
  let max = Number(body.max_tokens) || 0;
  const cap = Number(p.maxTokens) || 0;
  if (max && cap) max = Math.min(max, cap);
  return max;
}

/** `effort`: the rung the Reasoning Effort Router picked for this request (null = send none);
 *  `budget`: the thinking-block limit and the parameter that carries it (null = none) */
export function buildUpstream(
  body: AnyObj,
  p: RouterProvider,
  model: string,
  effort: string | null = null,
  budget: BudgetRoute = null,
): AnyObj {
  const req: AnyObj = {
    model,
    messages: convertMessages(systemText(body.system), body.messages ?? []),
    stream: !!body.stream,
  };

  const max = upstreamMax(body, p);
  if (max) req[isOpenAI(p) ? "max_completion_tokens" : "max_tokens"] = max;

  const reasoningOnly = isOpenAI(p) && /^(o\d|gpt-5)/i.test(model); // reject custom sampling
  if (!reasoningOnly) {
    // manual per-model knobs (Model Settings) win over what Claude Code sent
    const s = byModel(p.sampling, model);
    const num = (manual: string | undefined, fromBody: unknown) => {
      const m = manual === undefined || manual === "" ? NaN : Number(manual);
      if (Number.isFinite(m)) return m;
      return typeof fromBody === "number" ? fromBody : undefined;
    };
    const temperature = num(s?.temperature, body.temperature);
    const topP = num(s?.topP, body.top_p);
    if (temperature !== undefined) req.temperature = temperature;
    if (topP !== undefined) req.top_p = topP;
    const topK = s?.topK === undefined || s.topK === "" ? NaN : Number(s.topK);
    if (Number.isFinite(topK)) req.top_k = topK; // not in the OpenAI spec: providers that know it use it, the rest ignore it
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

  if (effort) req.reasoning_effort = effort;
  if (budget) setPath(req, budget.param, budget.tokens);

  if (req.stream) req.stream_options = { include_usage: true };
  return req;
}
