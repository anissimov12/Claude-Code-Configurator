/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { log } from "../system/logging";
import { rand } from "../system/util";
import type { AnyObj } from "../system/types";
import { noteCompletion, scaleTok, type ServedRec } from "../network/context";
import { completionTokens, mapStop, promptTokens } from "./response";

/** Turns OpenAI deltas into a valid Anthropic event sequence.
 *
 * Tool-call arguments are NOT emitted as they arrive. A provider sends a call in pieces
 * (the name, then the JSON in fragments) and interleaves them between parallel calls or with
 * text, so streaming the fragments straight into the block loses the tail: once text between
 * the pieces opens its own block, the call's block is already closed and the fragments after
 * it are dropped, so the model sees truncated or empty arguments. Instead every call is
 * collected here and flushed as one complete tool_use block at end(), in the order they were
 * announced. Claude Code reads tool_use blocks from the message it has assembled by
 * message_stop, so the later send costs nothing and the arguments stay whole. */
export class AnthropicEmitter {
  private idx = -1;
  private open: "text" | "thinking" | null = null;
  /** calls in announce order - flushed as whole blocks at end() */
  private calls: ToolState[] = [];
  /** provider delta index -> the call it currently carries; a reused index with a new id starts
   *  a new call in calls[] (the old one is not overwritten, its collected args must survive) */
  private byIndex = new Map<number, ToolState>();
  /** true only when at least one tool_use block was actually sent */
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

  private openBlock(kind: "text" | "thinking", block: AnyObj) {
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
    if (this.open === "thinking") this.delta({ type: "signature_delta", signature: "router" });
    this.send("content_block_stop", { type: "content_block_stop", index: this.idx });
    this.open = null;
  }

  /** the collected calls, one complete block each (a call with no argument fragments still gets
   *  "{}", so the input is never empty - some providers announce a call with only the name).
   *  A delta that announced no name is dropped: nothing to send, and no tool_use was implied. */
  private flushTools(): void {
    for (const t of this.calls) {
      if (!t.name) continue;
      this.idx++;
      this.send("content_block_start", {
        type: "content_block_start",
        index: this.idx,
        content_block: { type: "tool_use", id: t.id || `toolu_${rand()}`, name: t.name, input: {} },
      });
      this.send("content_block_delta", {
        type: "content_block_delta",
        index: this.idx,
        delta: { type: "input_json_delta", partial_json: t.args || "{}" },
      });
      this.send("content_block_stop", { type: "content_block_stop", index: this.idx });
      this.anyTool = true;
    }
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
    const fn = tc.function ?? {};
    let t = this.byIndex.get(key);
    // the provider index now carries a different id: that is the next call announced on it
    if (t && tc.id && t.id && t.id !== tc.id) t = undefined;
    if (!t) {
      t = { id: "", name: "", args: "" };
      this.calls.push(t);
      this.byIndex.set(key, t);
    }
    if (tc.id && !t.id) t.id = tc.id;
    if (fn.name && !t.name) t.name += fn.name;

    const args = typeof fn.arguments === "string" ? fn.arguments : fn.arguments ? JSON.stringify(fn.arguments) : "";
    if (args) t.args += args; // collected, not streamed: interleave cannot cut the tail off
  }

  end(finish: string | null, usage: { in: number; out: number }) {
    this.close();
    this.flushTools();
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
  /** the argument fragments as collected - streamed out as one input_json_delta at the end */
  args: string;
}

export const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache",
  connection: "keep-alive",
};

export function streamResponse(
  up: Response,
  rec: ServedRec,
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
              // the provider's own figures, when this stream carries them (stream_options)
              usage.in = promptTokens(ev.usage) || usage.in;
              usage.out = completionTokens(ev.usage) || usage.out;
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
            // outChars feeds the no-usage reportedOut fallback below: tool-call
            // arguments land in the context too, so count their fragments —
            // otherwise the estimate stands without them and the counter jumps
            // down by the args' size at a step that streamed a big Edit/Write
            for (const tc of d.tool_calls ?? []) {
              const a = tc.function?.arguments;
              if (typeof a === "string") outChars += a.length;
              else if (a) outChars += JSON.stringify(a).length;
              em.tool(tc);
            }
            if (ch.finish_reason) finish = ch.finish_reason;
          }
        }
        const reportedIn = usage.in || estIn;
        const reportedOut = usage.out || Math.ceil(outChars / 4);
        const realInput = usage.in || 0;
        const claudeInput = scaleTok(reportedIn, k);
        const realPct = window > 0 && realInput > 0 ? `${(realInput / window * 100).toFixed(2)}%` : "n/a";
        log(`${tag} TOKEN_CONTEXT | claude_code_input_tokens=${claudeInput} | provider_actual_input_tokens=${realInput || "n/a"} | provider_context_window=${window || "unknown"} | provider_context_used=${realPct} | scale=${k.toFixed(6)} | provider_output_tokens=${usage.out || "n/a"} | claude_code_output_tokens=${scaleTok(reportedOut, k)} | input_source=${usage.in ? "provider_usage" : "estimate_chars_div4"}`);
        noteCompletion(rec, usage.in, usage.out); // closes this request's /v1/context record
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
    // the provider's figures, the estimate of what was sent when it gave none
    in: scaleTok(promptTokens(json.usage) || estIn, k),
    out: scaleTok(completionTokens(json.usage), k),
  });
  return new Response(out.join(""), { headers: SSE_HEADERS });
}
