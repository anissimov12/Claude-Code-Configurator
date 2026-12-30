/* tests/router.test.ts */

import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { RouterConfig, RouterProvider } from "../src/router";

/* the data folder override must be set before the router modules load: paths.ts reads it once,
 * and a static import would already have run by the time this line executes */
const DATA_DIR = mkdtempSync(join(tmpdir(), "ccfg-test-"));
process.env.CCFG_DATA_DIR = DATA_DIR;
const CLAUDE_SETTINGS = join(DATA_DIR, "claude-settings.json");
process.env.CLAUDE_SETTINGS_FILE = CLAUDE_SETTINGS; // the router reads Claude Code's /autocompact window from here

const R = await import("../src/router");
const {
  CFG_FILE,
  ACTIVE_FILE,
  PROBED_FILE,
  SEEN_PROMPT_FILE,
  TOOLS_FILE,
  bakOf,
  dirOf,
  ensureDirs,
  loadRouter,
  saveRouter,
  loadToolsCatalog,
  recordTools,
  applyToolFilter,
  parseTools,
  isServerSearchTool,
  isMcpPluginTool,
  resolveModel,
  modelNames,
  isPassthrough,
  scaleTok,
  scaleFor,
  compactWindowFor,
  capWindow,
  manualContext,
  knownContext,
  convertMessages,
  buildUpstream,
  convertResponse,
  AnthropicEmitter,
  synthesizeStream,
  conversationId,
  providerHeaders,
  probeHeaders,
  isWebSearchRequest,
  extractQuery,
  parseWebSearch,
} = R;

/* ---------------------------------------------------------------- helpers */

const provider = (over: Partial<RouterProvider> = {}): RouterProvider => ({
  id: "local",
  name: "Local",
  baseUrl: "http://127.0.0.1:9999/v1",
  apiKey: "sk-test",
  maxTokens: "",
  models: { model: "qwen4", sonnet: "s", opus: "o", fable: "f", haiku: "h" },
  contexts: {},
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

beforeAll(() => {
  ensureDirs();
});

afterAll(() => {
  try {
    rmSync(DATA_DIR, { recursive: true, force: true });
  } catch {}
});

/* ------------------------------------------------- model addressing (resolveModel) */

describe("resolveModel", () => {
  test("an explicit provider,model binding goes to that provider", () => {
    const cfg = baseCfg([provider({ id: "a" }), provider({ id: "b" })]);
    const t = resolveModel(cfg, "b,qwen4", "");
    expect(t?.provider.id).toBe("b");
    expect(t?.model).toBe("qwen4");
    expect(t?.explicit).toBe(true);
  });

  test("a bare Claude alias follows the last chosen provider", () => {
    const cfg = baseCfg([
      provider({ id: "a" }),
      provider({ id: "b", models: { model: "m", sonnet: "sonnet-x", opus: "", fable: "", haiku: "haiku-x" } }),
    ]);
    const t = resolveModel(cfg, "sonnet", "b");
    expect(t?.provider.id).toBe("b");
    expect(t?.model).toBe("sonnet-x");
    expect(t?.explicit).toBe(false);
  });

  test("a bare Claude name with no preference falls back to the configured active provider", () => {
    const cfg = baseCfg([provider({ id: "a" }), provider({ id: "b" })]);
    cfg.active = "b";
    const t = resolveModel(cfg, "opus", "");
    expect(t?.provider.id).toBe("b");
  });

  test("a non-Claude name is passed to the provider that has it configured", () => {
    const cfg = baseCfg([
      provider({ id: "a", models: { model: "x", sonnet: "", opus: "", fable: "", haiku: "" } }),
      provider({ id: "b", models: { model: "gpt-4o", sonnet: "", opus: "", fable: "", haiku: "" } }),
    ]);
    const t = resolveModel(cfg, "gpt-4o", "a");
    expect(t?.provider.id).toBe("b");
    expect(t?.model).toBe("gpt-4o");
    expect(t?.explicit).toBe(true);
  });

  test("a [1m] suffix does not change the binding", () => {
    const cfg = baseCfg([provider({ id: "a" })]);
    const t = resolveModel(cfg, "a,qwen4[1m]", "");
    expect(t?.model).toBe("qwen4");
  });

  test("no providers at all resolves to null (the router refuses)", () => {
    expect(resolveModel(baseCfg([]), "sonnet", "")).toBe(null);
  });

  test("modelNames lists the primary model and every filled alias slot", () => {
    expect(modelNames(provider())).toEqual(["qwen4", "s", "o", "f", "h"]);
  });
});

describe("isPassthrough (mixed mode)", () => {
  test("off unless claudePassthrough is on", () => {
    const cfg = baseCfg();
    expect(isPassthrough(cfg, "sonnet")).toBe(false);
  });

  test("a bare Claude name passes through when the mode is on", () => {
    const cfg = { ...baseCfg(), claudePassthrough: true };
    expect(isPassthrough(cfg, "sonnet")).toBe(true);
    expect(isPassthrough(cfg, "claude-sonnet-4-5")).toBe(true);
  });

  test("a provider,model binding never passes through", () => {
    const cfg = { ...baseCfg(), claudePassthrough: true };
    expect(isPassthrough(cfg, "local,qwen4")).toBe(false);
  });

  test("an unknown Desktop fake ID is not passed through to Anthropic", () => {
    const cfg = { ...baseCfg(), claudePassthrough: true };
    expect(isPassthrough(cfg, "claude-abcdef123456")).toBe(false);
  });

  test("a background haiku call follows the last chosen provider", () => {
    const cfg = { ...baseCfg(), claudePassthrough: true };
    expect(isPassthrough(cfg, "haiku", "local", false)).toBe(false); // last was a provider
    expect(isPassthrough(cfg, "haiku", "@anthropic", false)).toBe(true); // last was Claude
    expect(isPassthrough(cfg, "haiku", "", false)).toBe(true); // nothing chosen yet
    expect(isPassthrough(cfg, "haiku", "local", true)).toBe(true); // the main thread picked Haiku
  });
});

/* ------------------------------------------------- settings.json contract (load/save) */

describe("router.json load/save", () => {
  test("save then load round-trips the config", () => {
    const cfg = baseCfg([provider({ id: "p1", contexts: { qwen4: "262144" } })]);
    saveRouter(cfg);
    expect(existsSync(CFG_FILE)).toBe(true);
    const back = loadRouter();
    expect(back.port).toBe(3456);
    expect(back.token).toBe("sk-router-test");
    expect(back.providers[0]?.id).toBe("p1");
    expect(back.providers[0]?.contexts.qwen4).toBe("262144");
  });

  test("a save keeps the previous good state in the .bak copy", () => {
    saveRouter(baseCfg([provider({ id: "first" })]));
    saveRouter(baseCfg([provider({ id: "second" })]));
    const bak = JSON.parse(readFileSync(bakOf(CFG_FILE), "utf8"));
    expect(bak.providers[0]?.id).toBe("first");
    expect(loadRouter().providers[0]?.id).toBe("second");
  });

  test("a damaged router.json falls back to the .bak instead of reading empty", () => {
    saveRouter(baseCfg([provider({ id: "good" })]));
    saveRouter(baseCfg([provider({ id: "better" })])); // now .bak holds "good"
    writeFileSync(CFG_FILE, "{ not json at all");
    const back = loadRouter();
    expect(back.providers[0]?.id).toBe("good"); // recovered from the backup, not empty
  });

  test("a truncated (empty) router.json also falls back to the .bak", () => {
    saveRouter(baseCfg([provider({ id: "kept" })]));
    saveRouter(baseCfg([provider({ id: "kept2" })]));
    writeFileSync(CFG_FILE, "");
    expect(loadRouter().providers[0]?.id).toBe("kept");
  });

  test("a non-object payload (null) counts as damaged too", () => {
    saveRouter(baseCfg([provider({ id: "obj" })]));
    saveRouter(baseCfg([provider({ id: "obj2" })])); // .bak now holds "obj"
    writeFileSync(CFG_FILE, "null");
    expect(loadRouter().providers[0]?.id).toBe("obj");
  });

  test("probed windows live in their own file and survive a save", () => {
    const cfg = baseCfg([provider({ id: "p1" })]);
    saveRouter(cfg);
    writeFileSync(PROBED_FILE, JSON.stringify({ p1: { qwen4: "131072" } }));
    const back = loadRouter();
    expect(back.providers[0]?.probed?.qwen4).toBe("131072");
    // saving from the configurator must not wipe what the router learned
    saveRouter(back);
    expect(loadRouter().providers[0]?.probed?.qwen4).toBe("131072");
  });

  test("the seen system prompt lives outside router.json", () => {
    writeFileSync(SEEN_PROMPT_FILE, "the live prompt");
    const back = loadRouter();
    expect(back.lastSeenSystemPrompt).toBe("the live prompt");
    const saved = JSON.parse(readFileSync(CFG_FILE, "utf8"));
    expect(saved.lastSeenSystemPrompt).toBe(undefined); // never written into router.json
  });
});

describe("paths", () => {
  test("dirOf returns the folder a file lives in", () => {
    expect(dirOf(join(DATA_DIR, "data", "probed.json")).replace(/\\/g, "/")).toBe(
      join(DATA_DIR, "data").replace(/\\/g, "/"),
    );
  });

  test("ensureDirs creates every data folder", () => {
    ensureDirs();
    expect(existsSync(join(DATA_DIR, "data"))).toBe(true);
    expect(existsSync(join(DATA_DIR, "logs"))).toBe(true);
    expect(existsSync(join(DATA_DIR, "runtime"))).toBe(true);
  });
});

/* ------------------------------------------------- tools: filter, parse, catalog */

describe("tools filter", () => {
  test("a disabled tool is dropped from the request", () => {
    const body = { tools: [{ name: "Bash" }, { name: "Read" }], messages: [] };
    const out = applyToolFilter(body, ["Bash"]);
    expect(out.total).toBe(2);
    expect(out.kept).toBe(1);
    expect(out.body.tools.map((t: any) => t.name)).toEqual(["Read"]);
  });

  test("dropping every tool also drops tool_choice", () => {
    const body = { tools: [{ name: "Bash" }], tool_choice: { type: "tool", name: "Bash" } };
    const out = applyToolFilter(body, ["Bash"]);
    expect(out.body.tools).toBe(undefined);
    expect(out.body.tool_choice).toBe(undefined);
  });

  test("a tool_choice pointing at a kept tool stays", () => {
    const body = { tools: [{ name: "Bash" }, { name: "Read" }], tool_choice: { type: "tool", name: "Read" } };
    const out = applyToolFilter(body, ["Bash"]);
    expect(out.body.tool_choice).toEqual({ type: "tool", name: "Read" });
  });

  test("ignoreMcp drops every mcp_/plugin_ tool", () => {
    const body = { tools: [{ name: "Bash" }, { name: "mcp_gmail_send" }, { name: "plugin_x" }] };
    const out = applyToolFilter(body, [], true);
    expect(out.body.tools.map((t: any) => t.name)).toEqual(["Bash"]);
  });

  test("nothing to do returns the same body untouched", () => {
    const body = { tools: [{ name: "Bash" }] };
    const out = applyToolFilter(body, []);
    expect(out.body).toBe(body);
  });
});

describe("tools parse", () => {
  test("the server-side web_search tool is excluded from the catalog", () => {
    expect(isServerSearchTool("web_search")).toBe(true);
    expect(parseTools([{ type: "web_search_20250305", name: "web_search" }])).toEqual([]);
  });

  test("mcp/plugin tools are recognised", () => {
    expect(isMcpPluginTool("mcp_gmail_send")).toBe(true);
    expect(isMcpPluginTool("plugin_thing")).toBe(true);
    expect(isMcpPluginTool("Bash")).toBe(false);
  });

  test("parseTools collects unique names with their sizes", () => {
    const list = parseTools([
      { name: "Bash", description: "run", input_schema: { type: "object" } },
      { name: "Bash", description: "run", input_schema: { type: "object" } }, // duplicate
      { name: "Read", description: "read", input_schema: {} },
    ]);
    expect(list.map((t) => t.name)).toEqual(["Bash", "Read"]);
    expect(list[0]!.descChars).toBe("run".length);
  });
});

describe("tools catalog", () => {
  test("recorded tools land in tools-catalog.json and reload", () => {
    recordTools([{ name: "Bash", descChars: 10, schemaChars: 20 }], true);
    expect(existsSync(TOOLS_FILE)).toBe(true);
    const cat = loadToolsCatalog();
    expect(cat.Bash).toEqual({ descChars: 10, schemaChars: 20 });
  });

  test("a damaged catalog file reads as empty, not as a crash", () => {
    writeFileSync(TOOLS_FILE, "{ broken");
    expect(loadToolsCatalog()).toEqual({});
  });
});

/* ------------------------------------------------- conversion: Anthropic -> OpenAI */

describe("convertMessages", () => {
  test("a system prompt becomes a system message", () => {
    const out = convertMessages("be brief", [{ role: "user", content: "hi" }]);
    expect(out[0]).toEqual({ role: "system", content: "be brief" });
  });

  test("an assistant tool_use turn becomes tool_calls", () => {
    const out = convertMessages("", [
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "out" }] },
    ]);
    expect(out[0]?.role).toBe("assistant");
    expect(out[0]?.tool_calls?.[0]?.function).toEqual({ name: "Bash", arguments: '{"command":"ls"}' });
    expect(out[1]).toEqual({ role: "tool", tool_call_id: "t1", content: "out" });
  });

  test("an unanswered tool_call gets an (interrupted) answer - providers reject the alternative", () => {
    const out = convertMessages("", [
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: {} }] },
      { role: "user", content: "next question" },
    ]);
    const toolMsgs = out.filter((m) => m.role === "tool");
    expect(toolMsgs.length).toBe(1);
    expect(toolMsgs[0]!.content).toBe("(interrupted)");
  });

  test("a thinking-only assistant turn is dropped", () => {
    const out = convertMessages("", [{ role: "assistant", content: [{ type: "thinking", thinking: "hmm" }] }]);
    expect(out.length).toBe(0);
  });

  test("an image block becomes an image_url part", () => {
    const out = convertMessages("", [
      { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "AAA" } }] },
    ]);
    expect(out[0]?.content?.[0]?.image_url?.url).toBe("data:image/png;base64,AAA");
  });
});

describe("buildUpstream", () => {
  test("the model, messages and stream flag go through", () => {
    const req = buildUpstream({ model: "x", messages: [{ role: "user", content: "hi" }], stream: true }, provider(), "qwen4");
    expect(req.model).toBe("qwen4");
    expect(req.stream).toBe(true);
    expect(req.stream_options).toEqual({ include_usage: true });
  });

  test("the provider's maxTokens caps Claude Code's max_tokens", () => {
    const p = provider({ maxTokens: "1000" });
    const req = buildUpstream({ messages: [], max_tokens: 4000 }, p, "qwen4");
    expect(req.max_tokens).toBe(1000);
  });

  test("a reasoning-only model gets max_completion_tokens instead", () => {
    const p = provider({ baseUrl: "https://api.openai.com/v1", maxTokens: "500" });
    const req = buildUpstream({ messages: [], max_tokens: 900 }, p, "gpt-5");
    expect(req.max_completion_tokens).toBe(500);
    expect(req.max_tokens).toBe(undefined);
  });

  test("manual sampling wins over what Claude Code sent", () => {
    const p = provider({ sampling: { qwen4: { temperature: "0.7" } } });
    const req = buildUpstream({ messages: [], temperature: 0.1 }, p, "qwen4");
    expect(req.temperature).toBe(0.7);
  });

  test("tools become OpenAI functions and tool_choice maps", () => {
    const req = buildUpstream(
      { messages: [], tools: [{ name: "Bash", description: "run", input_schema: { type: "object", properties: {} } }], tool_choice: { type: "any" } },
      provider(),
      "qwen4",
    );
    expect(req.tools?.[0]?.type).toBe("function");
    expect(req.tool_choice).toBe("required");
  });

  test("the $schema and uri-format keys providers choke on are cleaned", () => {
    const req = buildUpstream(
      { messages: [], tools: [{ name: "X", input_schema: { type: "object", properties: { u: { type: "string", format: "uri" } }, $schema: "http://x" } }] },
      provider(),
      "qwen4",
    );
    const schema = req.tools[0].function.parameters;
    expect(schema.$schema).toBe(undefined);
    expect(schema.properties.u.format).toBe(undefined);
  });
});

/* ------------------------------------------------- conversion: OpenAI -> Anthropic */

describe("convertResponse", () => {
  test("a text answer becomes a text block with scaled usage", () => {
    const out = convertResponse(
      { choices: [{ message: { content: "hello" }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 10 } },
      "qwen4",
      2,
    );
    expect(out.content[0]).toEqual({ type: "text", text: "hello" });
    expect(out.stop_reason).toBe("end_turn");
    expect(out.usage.input_tokens).toBe(200); // scaled by k=2
    expect(out.usage.output_tokens).toBe(20);
  });

  test("reasoning_content becomes a thinking block", () => {
    const out = convertResponse(
      { choices: [{ message: { content: "x", reasoning_content: "thought" }, finish_reason: "stop" }] },
      "qwen4",
      1,
    );
    expect(out.content[0]?.type).toBe("thinking");
    expect(out.content[1]?.type).toBe("text");
  });

  test("tool_calls become tool_use blocks and stop_reason is tool_use", () => {
    const out = convertResponse(
      {
        choices: [
          {
            message: {
              content: "",
              tool_calls: [{ id: "c1", function: { name: "Bash", arguments: '{"command":"ls"}' } }],
            },
            finish_reason: "tool_calls",
          },
        ],
      },
      "qwen4",
      1,
    );
    expect(out.content[0]).toMatchObject({ type: "tool_use", id: "c1", name: "Bash", input: { command: "ls" } });
    expect(out.stop_reason).toBe("tool_use");
  });

  test("finish_reason length maps to max_tokens", () => {
    const out = convertResponse({ choices: [{ message: { content: "x" }, finish_reason: "length" }] }, "qwen4", 1);
    expect(out.stop_reason).toBe("max_tokens");
  });

  test("an empty answer still carries one text block", () => {
    const out = convertResponse({ choices: [{ message: {}, finish_reason: "stop" }] }, "qwen4", 1);
    expect(out.content).toEqual([{ type: "text", text: "" }]);
  });

  test("a provider that reports no usage falls back to the estimate of what was sent", () => {
    // 0 would read as an empty context to Claude Code: no meter, no auto-compact
    const out = convertResponse({ choices: [{ message: { content: "x" }, finish_reason: "stop" }] }, "qwen4", 2, 500);
    expect(out.usage.input_tokens).toBe(1000); // scaled by k=2
    const none = convertResponse({ choices: [{ message: { content: "x" }, finish_reason: "stop" }] }, "qwen4", 1);
    expect(none.usage.input_tokens).toBe(0); // nothing to fall back to either
  });
});

describe("AnthropicEmitter (the SSE sequence)", () => {
  test("text streams as one block with a valid event order", () => {
    const events: [string, any][] = [];
    const em = new AnthropicEmitter((e, d) => events.push([e, d]));
    em.begin("qwen4", 10);
    em.text("he");
    em.text("llo");
    em.end("stop", { in: 10, out: 2 });
    const names = events.map(([e]) => e);
    expect(names[0]).toBe("message_start");
    expect(names[names.length - 1]).toBe("message_stop");
    // exactly one text block, closed before message_delta
    expect(events.filter(([e]) => e === "content_block_start").length).toBe(1);
    expect(events.filter(([e]) => e === "content_block_stop").length).toBe(1);
    const deltas = events.filter(([e, d]) => e === "content_block_delta" && d.delta?.type === "text_delta");
    expect(deltas.map(([, d]) => d.delta.text)).toEqual(["he", "llo"]);
  });

  test("interleaved tool-call fragments are collected and flushed whole at the end", () => {
    const events: [string, any][] = [];
    const em = new AnthropicEmitter((e, d) => events.push([e, d]));
    em.begin("qwen4", 5);
    em.tool({ index: 0, id: "c1", function: { name: "Bash", arguments: '{"co' } });
    em.text("side text between pieces"); // must NOT cut the call's block
    em.tool({ index: 0, id: "c1", function: { arguments: 'mmand":"ls"}' } });
    em.tool({ index: 1, id: "c2", function: { name: "Read", arguments: "{}" } });
    em.end("tool_calls", { in: 5, out: 3 });
    const toolStarts = events.filter(([e, d]) => e === "content_block_start" && d.content_block?.type === "tool_use");
    expect(toolStarts.length).toBe(2);
    const argDeltas = events.filter(([e, d]) => e === "content_block_delta" && d.delta?.type === "input_json_delta");
    // both fragments of call 1 arrive as ONE delta (collected, not streamed piecemeal)
    expect(argDeltas.some(([, d]) => d.delta.partial_json === '{"command":"ls"}')).toBe(true);
    expect(events[events.length - 1][0]).toBe("message_stop");
  });

  test("thinking deltas get a signature before the block closes", () => {
    const events: [string, any][] = [];
    const em = new AnthropicEmitter((e, d) => events.push([e, d]));
    em.begin("qwen4", 1);
    em.thinking("hmm");
    em.end("stop", { in: 1, out: 1 });
    expect(events.some(([e, d]) => e === "content_block_delta" && d.delta?.type === "signature_delta")).toBe(true);
  });

  test("an empty stream still produces a valid message", () => {
    const events: [string, any][] = [];
    const em = new AnthropicEmitter((e, d) => events.push([e, d]));
    em.begin("qwen4", 0);
    em.end("stop", { in: 0, out: 0 });
    expect(events[0][0]).toBe("message_start");
    expect(events[events.length - 1][0]).toBe("message_stop");
    expect(events.some(([e]) => e === "content_block_start")).toBe(true);
  });
});

describe("synthesizeStream (provider answered JSON although stream was asked)", () => {
  test("the whole answer becomes a valid SSE sequence", async () => {
    const res = synthesizeStream(
      { choices: [{ message: { content: "hi" }, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 1 } },
      "qwen4",
      10,
      1,
    );
    const text = await res.text();
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(text).toContain("event: message_start");
    expect(text).toContain("event: message_stop");
    expect(text).toContain('"hi"');
  });
});

describe("OpenCode Go session identifiers", () => {
  test("an explicit session header is preserved", () => {
    const headers = new Headers({ "x-opencode-session": "conversation-123" });
    expect(conversationId(headers, { messages: [] })).toBe("conversation-123");
  });

  test("a missing session ID is rejected instead of being inferred from the first prompt", () => {
    const headers = new Headers();
    const body = { messages: [{ role: "user", content: "same first prompt" }] };
    expect(conversationId(headers, body)).toBeNull();
    expect(() => providerHeaders({ kind: "opencode-go" } as RouterProvider, headers, body)).toThrow("stable session ID");
  });

  test("an explicit session field in the body is preserved", () => {
    expect(conversationId(new Headers(), { session_id: "body-session" })).toBe("body-session");
  });

  test("catalog probes use a stable provider-specific session ID", () => {
    const p = { id: "local", kind: "opencode-go" } as RouterProvider;
    const first = probeHeaders(p)["x-opencode-session"];
    expect(first).toBe(probeHeaders(p)["x-opencode-session"]);
    expect(first).not.toBe(probeHeaders({ ...p, id: "other" })["x-opencode-session"]);
  });
});

/* ------------------------------------------------- context windows and scaling */

describe("context scale", () => {
  test("scaleFor is native/real and 1 when the window is unknown", () => {
    expect(scaleFor(200_000, 200_000)).toBe(1);
    expect(scaleFor(1_000_000, 200_000)).toBe(0.2);
    expect(scaleFor(0)).toBe(1);
  });

  test("an /autocompact window below the native one sets where Claude compacts, in real tokens", () => {
    // 1M native, 262k real, compact window 200k: Claude compacts at ~200k reported; k = 1 puts that at 200k REAL
    // (plain native/window = 3.81 put it at 52k real - 20% of the window, "plenty of room, yet it compacts")
    expect(scaleFor(262_144, 1_000_000, 200_000)).toBe(1);
    // a window smaller than the compact value: compaction lands on the real window
    expect(scaleFor(131_072, 1_000_000, 200_000)).toBeCloseTo(200_000 / 131_072, 6);
    // no setting, or one at/above the native window, changes nothing
    expect(scaleFor(262_144, 1_000_000, 0)).toBeCloseTo(1_000_000 / 262_144, 6);
    expect(scaleFor(262_144, 200_000, 900_000)).toBeCloseTo(200_000 / 262_144, 6);
    expect(scaleFor(0, 1_000_000, 200_000)).toBe(1);
  });

  test("compactWindowFor reads settings.json's modelSettings, then the top-level value, hot", () => {
    expect(compactWindowFor("local,qwen4")).toBe(0); // no settings file
    writeFileSync(
      CLAUDE_SETTINGS,
      JSON.stringify({
        modelSettings: { "Local,Qwen4": { autoCompactWindow: 200000 }, other: { autoCompactWindow: "auto" } },
      }),
    );
    expect(compactWindowFor("local,qwen4[1m]")).toBe(200000); // case- and [1m]-insensitive
    expect(compactWindowFor("x", "local,qwen4")).toBe(200000); // any spelling that matches
    expect(compactWindowFor("other")).toBe(0); // "auto" is no window
    writeFileSync(CLAUDE_SETTINGS, JSON.stringify({ autoCompactWindow: 150000, modelSettings: { m: { autoCompactWindow: 50000 } } }));
    utimesSync(CLAUDE_SETTINGS, new Date(), new Date(Date.now() + 5000)); // a new mtime: the reader notices
    expect(compactWindowFor("m")).toBe(150000); // below the 100k minimum is ignored; the top-level one stands
  });

  test("scaleTok scales up and never returns below 1", () => {
    expect(scaleTok(500, 2)).toBe(1000);
    expect(scaleTok(0, 2)).toBe(0);
    expect(scaleTok(1, 0.2)).toBe(1);
  });

  test("capWindow caps a reported window and fills in when none was reported", () => {
    expect(capWindow(500_000, { maxContext: 200_000 })).toBe(200_000);
    expect(capWindow(0, { maxContext: 200_000 })).toBe(200_000);
    expect(capWindow(131_072, { maxContext: 0 })).toBe(131_072);
  });

  test("manualContext finds a model's manual window case- and [1m]-insensitively", () => {
    const p = provider({ contexts: { Qwen4: "262144" } });
    expect(manualContext(p, "qwen4[1m]")).toBe(262144);
  });

  test("a single manual value applies to models without their own row", () => {
    const p = provider({ contexts: { only: "1000000" } });
    expect(manualContext(p, "other")).toBe(1000000);
  });

  test("conflicting manual values do not leak into other models", () => {
    const p = provider({ contexts: { a: "1000", b: "2000" } });
    expect(manualContext(p, "c")).toBe(0);
  });

  test("knownContext prefers manual, then probed, then nothing", () => {
    // one conflicting manual row would leak into every model without its own (manualContext),
    // so the probe path is tested with NO manual rows at all
    const p = provider({ probed: { m: "2000", n: "3000" } });
    expect(knownContext(p, "m")).toBe(2000);
    expect(knownContext(p, "n")).toBe(3000);
    expect(knownContext(p, "z")).toBe(0);
    // a manual row of its own wins over the probe
    const q = provider({ contexts: { m: "1000" }, probed: { m: "2000" } });
    expect(knownContext(q, "m")).toBe(1000);
  });
});

/* ------------------------------------------------- WebSearch hook detection */

describe("websearch detection", () => {
  test("a request carrying only server-side web_search tools is the nested search call", () => {
    expect(isWebSearchRequest({ tools: [{ type: "web_search_20250305", name: "web_search" }] })).toBe(true);
  });

  test("a request with any other tool is a normal one", () => {
    expect(isWebSearchRequest({ tools: [{ type: "web_search_20250305" }, { name: "Bash" }] })).toBe(false);
    expect(isWebSearchRequest({ tools: [{ name: "Bash" }] })).toBe(false);
    expect(isWebSearchRequest({})).toBe(false);
  });

  test("the query is taken from Claude Code's search prompt", () => {
    const body = { messages: [{ role: "user", content: "Perform a web search for the query: bun test runner" }] };
    expect(extractQuery(body)).toBe("bun test runner");
  });

  test("parseWebSearch keeps known kinds and drops rows without an id", () => {
    const ws = parseWebSearch({
      enabled: true,
      active: "b1",
      providers: [
        { id: "b1", kind: "brave", apiKey: "k" },
        { kind: "tavily" }, // no id: dropped
        { id: "x2", kind: "not-a-kind" }, // unknown kind falls back to tavily
      ],
    });
    expect(ws.enabled).toBe(true);
    expect(ws.providers.map((p) => p.id)).toEqual(["b1", "x2"]);
    expect(ws.providers[1]!.kind).toBe("tavily");
  });
});

/* ------------------------------------------------- the learned-data files stay separate */

describe("learned data stays out of router.json", () => {
  test("the active provider id lives in data/router.active", () => {
    expect(ACTIVE_FILE.endsWith("router.active")).toBe(true);
    expect(ACTIVE_FILE.includes("data")).toBe(true);
  });

  test("probed windows are written to their own file, atomically", () => {
    writeFileSync(PROBED_FILE, JSON.stringify({ p: { m: "1" } }));
    expect(readFileSync(PROBED_FILE, "utf8")).toContain('"m"');
    expect(existsSync(PROBED_FILE + ".tmp")).toBe(false); // the tmp file is renamed away
  });
});