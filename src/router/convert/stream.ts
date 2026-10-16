/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { log } from "../system/logging";
import { rand } from "../system/util";
import type { AnyObj } from "../system/types";
import { scaleTok } from "../network/context";
import { mapStop } from "./response";

/** Turns OpenAI deltas into a valid Anthropic event sequence. */
export class AnthropicEmitter {
  private idx = -1;
  private open: "text" | "thinking" | "tool" | null = null;
  private tools = new Map<number, ToolState>();
  private cur: ToolState | null = null;
  anyTool = false;

  constructor(private send: (event: string, data: AnyObj) => void) {}

  begin(model: string, inputTokens: number) {
    this.send("message_start", {
      type: "message_start",
      message: {
        id: `msg_${rand()}`,
        type: "message",
        role: "assistant",
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: inputTokens, output_tokens: 1 },
      },
    });
    this.send("ping", { type: "ping" });
  }

  private delta(delta: AnyObj) {
    this.send("content_block_delta", { type: "content_block_delta", index: this.idx, delta });
  }

  private openBlock(kind: "text" | "thinking" | "tool", block: AnyObj) {
    this.close();
    this.idx++;
    this.open = kind;
    this.send("content_block_start", {
      type: "content_block_start",
      index: this.idx,
      content_block: block,
    });
  }

  close() {
    if (!this.open) return;
    if (this.open === "tool" && this.cur && !this.cur.sawArgs)
      this.delta({ type: "input_json_delta", partial_json: "{}" });
    if (this.open === "thinking") this.delta({ type: "signature_delta", signature: "router" });
    this.send("content_block_stop", { type: "content_block_stop", index: this.idx });
    this.open = null;
    this.cur = null;
  }

  text(s: string) {
    if (this.open !== "text") this.openBlock("text", { type: "text", text: "" });
    this.delta({ type: "text_delta", text: s });
  }

  thinking(s: string) {
    if (this.open !== "thinking") this.openBlock("thinking", { type: "thinking", thinking: "" });
    this.delta({ type: "thinking_delta", thinking: s });
  }

  tool(tc: AnyObj) {
    const key = Number.isInteger(tc.index) ? tc.index : 0;
    let t = this.tools.get(key);
    // some providers reuse index 0 for every call and tell them apart by id only
    if (t && tc.id && t.id && tc.id !== t.id) t = undefined;
    if (!t) {
      t = { id: "", name: "", started: false, pending: "", sawArgs: false };
      this.tools.set(key, t);
    }
    if (tc.id && !t.id) t.id = tc.id;
    const fn = tc.function ?? {};
    if (fn.name && !t.started) t.name += fn.name;

    if (!t.started && t.name) {
      this.openBlock("tool", {
        type: "tool_use",
        id: t.id || `toolu_${rand()}`,
        name: t.name,
        input: {},
      });
      t.started = true;
      this.cur = t;
      this.anyTool = true;
      if (t.pending) {
        this.delta({ type: "input_json_delta", partial_json: t.pending });
        t.sawArgs = true;
        t.pending = "";
      }
    }

    const args = typeof fn.arguments === "string" ? fn.arguments : fn.arguments ? JSON.stringify(fn.arguments) : "";
    if (!args) return;
    if (!t.started) t.pending += args;
    else if (this.cur === t && this.open === "tool") {
      this.delta({ type: "input_json_delta", partial_json: args });
      t.sawArgs = true;
    }
  }

  end(finish: string | null, usage: { in: number; out: number }) {
    this.close();
    if (this.idx < 0) {
      this.openBlock("text", { type: "text", text: "" });
      this.close();
    }
    this.send("message_delta", {
      type: "message_delta",
      delta: { stop_reason: mapStop(finish, this.anyTool), stop_sequence: null },
      usage: { input_tokens: usage.in, output_tokens: usage.out },
    });
    this.send("message_stop", { type: "message_stop" });
  }
}

export interface ToolState {
  id: string;
  name: string;
  started: boolean;
  pending: string;
  sawArgs: boolean;
}

export const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache",
  connection: "keep-alive",
};

export function streamResponse(
  up: Response,
  incoming: string,
  ac: AbortController,
  estIn: number,
  tag: string,
  k: number,
  window: number,
): Response {
  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      let closed = false;
      const send = (event: string, data: AnyObj) => {
        if (closed) return;
        try {
          ctrl.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const em = new AnthropicEmitter(send);
      em.begin(incoming, scaleTok(estIn, k));
      timer = setInterval(() => send("ping", { type: "ping" }), 10_000);

      let finish: string | null = null;
      const usage = { in: 0, out: 0 };
      let outChars = 0;

      try {
        if (!up.body) throw new Error("empty upstream body");
        const reader = up.body.getReader();
        const dec = new TextDecoder();
        let buf = "";

        outer: for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });

          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).replace(/\r$/, "");
            buf = buf.slice(nl + 1);
            if (!line.startsWith("data:")) continue; // comments / keep-alives
            const payload = line.slice(5).trim();
            if (!payload) continue;
            if (payload === "[DONE]") break outer;

            let ev: AnyObj;
            try {
              ev = JSON.parse(payload);
            } catch {
              continue;
            }
            if (ev.error) throw new Error(ev.error.message ?? JSON.stringify(ev.error));
            if (ev.usage) {
              usage.in = ev.usage.prompt_tokens ?? usage.in;
              usage.out = ev.usage.completion_tokens ?? usage.out;
            }
            const ch = ev.choices?.[0];
            if (!ch) continue;
            const d = ch.delta ?? {};
            const think = d.reasoning_content ?? d.reasoning;
            if (typeof think === "string" && think) {
              outChars += think.length;
              em.thinking(think);
            }
            if (typeof d.content === "string" && d.content) {
              outChars += d.content.length;
              em.text(d.content);
            }
            for (const tc of d.tool_calls ?? []) em.tool(tc);
            if (ch.finish_reason) finish = ch.finish_reason;
          }
        }
        const reportedIn = usage.in || estIn;
        const reportedOut = usage.out || Math.ceil(outChars / 4);
        const realInput = usage.in || 0;
        const claudeInput = scaleTok(reportedIn, k);
        const realPct = window > 0 && realInput > 0 ? `${(realInput / window * 100).toFixed(2)}%` : "n/a";
        log(`${tag} TOKEN_CONTEXT | claude_code_input_tokens=${claudeInput} | provider_actual_input_tokens=${realInput || "n/a"} | provider_context_window=${window || "unknown"} | provider_context_used=${realPct} | scale=${k.toFixed(6)} | provider_output_tokens=${usage.out || "n/a"} | claude_code_output_tokens=${scaleTok(reportedOut, k)} | input_source=${usage.in ? "provider_usage" : "estimate_chars_div4"}`);
        em.end(finish, {
          in: scaleTok(reportedIn, k),
          out: scaleTok(reportedOut, k),
        });
      } catch (e) {
        if (!ac.signal.aborted) {
          const message = (e as Error).message;
          log(`${tag} stream error: ${message}`);
          send("error", { type: "error", error: { type: "api_error", message: `[router] ${message}` } });
        }
      } finally {
        clearInterval(timer);
        closed = true;
        try {
          ctrl.close();
        } catch {}
      }
    },
    cancel() {
      clearInterval(timer);
      ac.abort(); // Claude Code pressed Esc - stop paying for tokens
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}

// provider ignored stream:true and answered with plain JSON
export function synthesizeStream(json: AnyObj, incoming: string, estIn: number, k: number): Response {
  const out: string[] = [];
  const em = new AnthropicEmitter((e, d) => out.push(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`));
  em.begin(incoming, scaleTok(estIn, k));
  const ch = json.choices?.[0] ?? {};
  const m = ch.message ?? {};
  const think = m.reasoning_content ?? m.reasoning;
  if (think) em.thinking(think);
  if (typeof m.content === "string" && m.content) em.text(m.content);
  (m.tool_calls ?? []).forEach((tc: AnyObj, i: number) =>
    em.tool({ index: i, id: tc.id, function: tc.function }),
  );
  em.end(ch.finish_reason, {
    in: scaleTok(json.usage?.prompt_tokens ?? estIn, k),
    out: scaleTok(json.usage?.completion_tokens ?? 0, k),
  });
  return new Response(out.join(""), { headers: SSE_HEADERS });
}
