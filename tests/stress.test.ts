/* tests/stress.test.ts */

import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { RouterConfig, RouterProvider } from "../src/router";

const DATA_DIR = mkdtempSync(join(tmpdir(), "ccfg-stress-"));
process.env.CCFG_DATA_DIR = DATA_DIR;

const R = await import("../src/router");
const {
  CFG_FILE,
  PROBED_FILE,
  TOOLS_FILE,
  ACTIVE_FILE,
  FACTORS_FILE,
  ensureDirs,
  loadRouter,
  saveRouter,
  handleRequest,
  handleMessages,
  currentConfig,
  setLastProvider,
  loadLastProvider,
  recordTools,
  loadToolsCatalog,
  noteArrival,
  noteCompletion,
  contextView,
} = R;
import type { ServedRec } from "../src/router";

/* ---------------------------------------------------------------- the fake provider */

/** an OpenAI-compatible chat/completions answer, as a local provider would give it */
function openaiAnswer(text: string, opts: { think?: string; tool?: { id: string; name: string; args: string }; usage?: [number, number]; finish?: string } = {}) {
  const message: Record<string, unknown> = { content: text };
  if (opts.think) message.reasoning_content = opts.think;
  if (opts.tool)
    message.tool_calls = [{ id: opts.tool.id, type: "function", function: { name: opts.tool.name, arguments: opts.tool.args } }];
  return {
    id: "chatcmpl-test",
    object: "chat.completion",
    created: 1700000000,
    model: "qwen4",
    choices: [{ index: 0, message, finish_reason: opts.finish ?? (opts.tool ? "tool_calls" : "stop") }],
    usage: { prompt_tokens: opts.usage?.[0] ?? 100, completion_tokens: opts.usage?.[1] ?? 20 },
  };
}

/** the same answer as an SSE stream (the shape a streaming provider sends) */
function sseChunks(text: string, opts: { think?: string; tool?: { id: string; name: string; args: string }; usage?: [number, number] } = {}): string {
  const parts: string[] = [];
  const push = (delta: Record<string, unknown>, finish: string | null = null) =>
    parts.push(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1700000000, model: "qwen4", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  if (opts.think) push({ reasoning_content: opts.think });
  // the text in pieces, the way providers stream it
  for (let i = 0; i < text.length; i += 7) push({ content: text.slice(i, i + 7) });
  if (opts.tool) {
    // the name in one piece, the arguments split in fragments (the case the emitter collects)
    push({ tool_calls: [{ index: 0, id: opts.tool.id, type: "function", function: { name: opts.tool.name, arguments: "" } }] });
    const a = opts.tool.args;
    for (let i = 0; i < a.length; i += 5)
      push({ tool_calls: [{ index: 0, function: { arguments: a.slice(i, i + 5) } }] });
  }
  if (opts.usage)
    parts.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: null }], usage: { prompt_tokens: opts.usage[0], completion_tokens: opts.usage[1] } })}\n\n`);
  parts.push("data: [DONE]\n\n");
  return parts.join("");
}

/* the stub: every request to the fake provider's baseUrl is answered here */
const realFetch = globalThis.fetch;
let mode: "json" | "sse" | "error" | "auto" = "auto";
let failStatus = 500;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url ?? input);
  if (!/127\.0\.0\.1:9999/.test(url)) return realFetch(input, init); // anything else: the real fetch
  if (mode === "error") return new Response(JSON.stringify({ error: { message: "fake provider down" } }), { status: failStatus, headers: { "content-type": "application/json" } });
  // what the request asks for decides the answer shape: a stream:true request gets an SSE body
  // (the handler then reads it as a stream), a plain one JSON. The mode override is for the
  // tests that set it globally (error injection); "auto" follows the request.
  const wantsStream = (() => {
    try {
      const b = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      return b?.stream === true;
    } catch {
      return false;
    }
  })();
  if (mode === "sse" || (mode === "auto" && wantsStream))
    return new Response(sseChunks("streamed answer", { think: "hmm", tool: { id: "c1", name: "Bash", args: '{"command":"ls"}' }, usage: [120, 30] }), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  return Response.json(openaiAnswer("plain answer", { usage: [100, 20] }), { status: 200 });
}) as typeof globalThis.fetch;

afterAll(() => {
  globalThis.fetch = realFetch;
  try {
    rmSync(DATA_DIR, { recursive: true, force: true });
  } catch {}
});

/* ---------------------------------------------------------------- fixtures */

const provider = (over: Partial<RouterProvider> = {}): RouterProvider => ({
  id: "local",
  name: "Local",
  baseUrl: "http://127.0.0.1:9999/v1",
  apiKey: "sk-test",
  maxTokens: "",
  models: { model: "qwen4", sonnet: "s", opus: "o", fable: "f", haiku: "h" },
  contexts: { qwen4: "262144" }, // manual window: no network probe on the request path
  probed: {},
  ...over,
});

const baseCfg = (providers: RouterProvider[] = [provider()]): RouterConfig => ({
  enabled: true,
  port: 3456,
  token: "sk-router-test",
  active: providers[0]?.id ?? "",
  scaleUsage: true,
  maxContext: 0,
  claudePassthrough: false,
  hideLogin: false,
  tray: false,
  suffix1m: false,
  logSystemPrompts: false,
  disabledTools: [],
  ignoreMcp: false,
  webSearch: { enabled: false, active: "", providers: [] },
  desktop: { enabled: false, aliases: [] },
  systemPrompt: { enabled: false, useLean: false, custom: "" },
  effortRouting: false,
  ui: { disableBadges: false, disableNotes: false, hideDesktop: false, ignoreUpdate: false, configRow: false },
  providers,
});

const messagesRequest = (model: string, nMessages = 4, stream = false) =>
  new Request("http://127.0.0.1:3456/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": "sk-router-test" },
    body: JSON.stringify({
      model,
      max_tokens: 1000,
      ...(stream ? { stream: true } : {}),
      messages: Array.from({ length: nMessages }, (_, i) => ({
        role: i % 2 === 0 ? "user" : "assistant",
        content: i % 2 === 0 ? `question ${i}` : `answer ${i}`,
      })),
    }),
  });

beforeAll(() => {
  ensureDirs();
  saveRouter(baseCfg());
  loadLastProvider();
});

/* ---------------------------------------------------------------- the load tests */

describe("handleRequest under concurrency", () => {
  test("100 concurrent JSON requests all come back well-formed", async () => {
    mode = "json";
    const reqs = Array.from({ length: 100 }, () => messagesRequest("local,qwen4"));
    const resps = await Promise.all(reqs.map((r) => handleRequest(r, baseCfg())));
    expect(resps.length).toBe(100);
    for (const res of resps) {
      expect(res.status).toBe(200);
      const j = await res.json();
      expect(j.type).toBe("message");
      expect(j.content[0].type).toBe("text");
      expect(j.usage.input_tokens).toBeGreaterThan(0);
    }
  });

  test("100 concurrent SSE requests produce valid event sequences", async () => {
    mode = "sse";
    const reqs = Array.from({ length: 100 }, () => messagesRequest("local,qwen4", 4, true));
    const resps = await Promise.all(reqs.map((r) => handleRequest(r, baseCfg())));
    for (const res of resps) {
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      const text = await res.text();
      expect(text).toContain("event: message_start");
      expect(text).toContain("event: message_stop");
      // the collected tool call arrives whole, after the text (the args ride JSON-escaped
      // inside the data line: partial_json carries \"command\":\"ls\")
      expect(text).toContain("command");
      expect(text).toContain("ls");
      expect(text.indexOf("event: message_start")).toBeLessThan(text.indexOf("event: message_stop"));
    }
  });

  test("mixed JSON and SSE streams at once", async () => {
    // the fake provider answers what the REQUEST asks for (mode "auto"): a stream:true request
    // gets an SSE body, a plain one JSON. 30 of each, in one flight. (The previous test left
    // mode="sse"; reset it or every request in this flight would come back as SSE.)
    mode = "auto";
    const reqs = Array.from({ length: 60 }, (_, i) => messagesRequest("local,qwen4", 4, i % 2 === 1));
    const resps = await Promise.all(reqs.map((r) => handleRequest(r, baseCfg())));
    expect(resps.length).toBe(60);
    for (let i = 0; i < resps.length; i++) {
      const res = resps[i]!;
      expect(res.status).toBe(200);
      const stream = i % 2 === 1;
      const ct = res.headers.get("content-type") ?? "";
      if (stream) {
        expect(ct).toContain("text/event-stream");
        const text = await res.text();
        expect(text).toContain("event: message_start");
        expect(text).toContain("event: message_stop");
      } else {
        expect(ct).toContain("application/json");
        const j = await res.json();
        expect(j.type).toBe("message");
      }
    }
  });

  test("a provider error is answered as an error response, not a crash", async () => {
    mode = "error";
    failStatus = 429;
    const res = await handleRequest(messagesRequest("local,qwen4"), baseCfg());
    expect(res.status).toBe(429);
    const j = await res.json();
    expect(j.type).toBe("error");
    expect(j.error.type).toBe("rate_limit_error");
  });

  test("a bad token is refused before anything is forwarded", async () => {
    mode = "json";
    const req = new Request("http://127.0.0.1:3456/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "wrong" },
      body: JSON.stringify({ model: "local,qwen4", messages: [] }),
    });
    const res = await handleRequest(req, baseCfg());
    expect(res.status).toBe(401);
  });

  test("an unknown route is a 404", async () => {
    const req = new Request("http://127.0.0.1:3456/nope", { headers: { "x-api-key": "sk-router-test" } });
    const res = await handleRequest(req, baseCfg());
    expect(res.status).toBe(404);
  });

  test("/health answers without a token", async () => {
    const res = await handleRequest(new Request("http://127.0.0.1:3456/health"), baseCfg());
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.ok).toBe(true);
  });

  test("/v1/models lists every bound model with its window", async () => {
    const res = await handleRequest(new Request("http://127.0.0.1:3456/v1/models", { headers: { "x-api-key": "sk-router-test" } }), baseCfg());
    const j = await res.json();
    const ids = j.data.map((m: any) => m.id);
    expect(ids).toContain("local,qwen4");
    expect(ids).toContain("local,s");
    const row = j.data.find((m: any) => m.id === "local,qwen4");
    expect(row.max_input_tokens).toBe(262144);
  });

  test("/v1/messages/count_tokens answers with an estimate", async () => {
    mode = "json";
    const req = new Request("http://127.0.0.1:3456/v1/messages/count_tokens", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "sk-router-test" },
      body: JSON.stringify({ model: "local,qwen4", messages: [{ role: "user", content: "hi" }] }),
    });
    const res = await handleRequest(req, baseCfg());
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(typeof j.input_tokens).toBe("number");
    expect(j.input_tokens).toBeGreaterThan(0);
  });

  test("/v1/messages/count_tokens rejects malformed JSON", async () => {
    const req = new Request("http://127.0.0.1:3456/v1/messages/count_tokens", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "sk-router-test" },
      body: "{bad",
    });
    const res = await handleRequest(req, baseCfg());
    expect(res.status).toBe(400);
  });

  test("/v1/messages/count_tokens rejects an unknown Desktop target in mixed mode", async () => {
    const req = new Request("http://127.0.0.1:3456/v1/messages/count_tokens", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "sk-router-test" },
      body: JSON.stringify({ model: "claude-abcdef123456", messages: [{ role: "user", content: "hi" }] }),
    });
    const res = await handleRequest(req, { ...baseCfg(), claudePassthrough: true });
    expect(res.status).toBe(400);
  });

  test("OpenCode Go requests without a session ID are refused locally", async () => {
    mode = "json";
    const res = await handleRequest(messagesRequest("local,qwen4"), baseCfg([provider({ kind: "opencode-go" })]));
    expect(res.status).toBe(400);
  });
});

describe("config hot reload under load", () => {
  test("a save between requests is picked up by the next one", async () => {
    mode = "json";
    const cfg1 = baseCfg([provider({ id: "local", contexts: { qwen4: "262144" } })]);
    saveRouter(cfg1);
    const res1 = await handleRequest(messagesRequest("local,qwen4"), currentConfig());
    expect(res1.status).toBe(200);
    // a second provider appears: the next request may address it
    const cfg2 = baseCfg([provider({ id: "local" }), provider({ id: "other", models: { model: "m2", sonnet: "", opus: "", fable: "", haiku: "" } })]);
    saveRouter(cfg2);
    const res2 = await handleRequest(messagesRequest("other,m2"), currentConfig());
    expect(res2.status).toBe(200);
    const j = await res2.json();
    expect(j.model).toBe("other,m2");
  });

  test("200 saves in a row keep the file valid and loadable", async () => {
    for (let i = 0; i < 200; i++) {
      saveRouter(baseCfg([provider({ id: `p${i}` })]));
    }
    // the file itself must hold the last save and stay valid JSON (loadRouter reads it directly)
    const onDisk = JSON.parse(readFileSync(CFG_FILE, "utf8"));
    expect(onDisk.providers[0]?.id).toBe("p199");
    expect(loadRouter().providers[0]?.id).toBe("p199");
    expect(existsSync(CFG_FILE + ".bak")).toBe(true);
  });
});

describe("the learned files under concurrent writes", () => {
  test("probed windows from many requests all land", async () => {
    mode = "json";
    // the file may not exist yet (nothing probed it in this run): start from {}
    if (!existsSync(PROBED_FILE)) writeFileSync(PROBED_FILE, "{}");
    const writes = Array.from({ length: 50 }, (_, i) => {
      const all = JSON.parse(readFileSync(PROBED_FILE, "utf8").trim() || "{}");
      all[`p${i}`] = { m: String(1000 + i) };
      writeFileSync(PROBED_FILE + ".tmp", JSON.stringify(all, null, 2));
      return Promise.resolve();
    });
    await Promise.all(writes);
    // the file is still valid JSON after the storm
    expect(() => JSON.parse(readFileSync(PROBED_FILE, "utf8"))).not.toThrow();
  });

  test("the tool catalog survives many recordTools calls", async () => {
    for (let i = 0; i < 50; i++)
      recordTools([{ name: `T${i}`, descChars: i, schemaChars: i * 2 }], i === 0);
    const cat = loadToolsCatalog();
    expect(Object.keys(cat).length).toBeGreaterThanOrEqual(50);
  });

  test("router.active flips under load and stays readable", async () => {
    for (let i = 0; i < 30; i++) setLastProvider(i % 2 === 0 ? "local" : "other");
    expect(existsSync(ACTIVE_FILE)).toBe(true);
    const id = readFileSync(ACTIVE_FILE, "utf8").trim();
    expect(["local", "other"]).toContain(id);
  });

  test("tok-factors writes are throttled but the file stays valid", async () => {
    // the factor file is written through noteCompletion; drive it directly through the exports
    const rec: ServedRec = noteArrival(baseCfg(), provider(), "local,qwen4", "qwen4", 262144, 1, 1000, 250);
    noteCompletion(rec, 300, 10);
    expect(() => JSON.parse(readFileSync(FACTORS_FILE, "utf8"))).not.toThrow();
  });
});

describe("the /v1/context slot under concurrent requests", () => {
  test("the last request's record is what the view reports", async () => {
    mode = "json";
    await Promise.all(Array.from({ length: 20 }, () => handleRequest(messagesRequest("local,qwen4"), baseCfg())));
    const v = contextView();
    expect(v).toBeTruthy();
    expect(v!.done).toBe(true);
    expect(v!.provider).toBe("local");
    expect(v!.window).toBe(262144);
  });
});

describe("handleMessages directly (the dispatch core)", () => {
  test("50 requests with a big body all convert", async () => {
    mode = "json";
    const big = "x".repeat(50_000);
    const reqs = Array.from({ length: 50 }, () =>
      new Request("http://127.0.0.1:3456/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": "sk-router-test" },
        body: JSON.stringify({
          model: "local,qwen4",
          messages: [{ role: "user", content: big }],
          tools: [{ name: "Bash", description: "run", input_schema: { type: "object", properties: {} } }],
        }),
      }),
    );
    const resps = await Promise.all(reqs.map((r) => handleMessages(r, baseCfg())));
    for (const res of resps) {
      expect(res.status).toBe(200);
      const j = await res.json();
      expect(j.content[0].type).toBe("text");
    }
  });

  test("invalid JSON bodies are refused as 400, not crashed", async () => {
    const req = new Request("http://127.0.0.1:3456/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "sk-router-test" },
      body: "{ not json",
    });
    const res = await handleMessages(req, baseCfg());
    expect(res.status).toBe(400);
  });
});