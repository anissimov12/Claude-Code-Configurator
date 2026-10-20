/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/config.js (GLOBAL Configuration)*/

import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { loadRouter, routerUrl } from "./router/index";

export type Json = Record<string, any>;
export type Env = Record<string, string>;

// Another file: ccfg --file <path>
export const argv = process.argv.slice(2);
const fileIdx = argv.indexOf("--file");
export const CONFIG_PATH =
  fileIdx >= 0 && argv[fileIdx + 1]
    ? resolve(argv[fileIdx + 1]!.replace(/^~/, homedir()))
    : join(homedir(), ".claude", "settings.json");

export const APP_VERSION = "0.3.34"; // keep in sync with package.json version

/* The changelog (shown full-screen from the main menu). Newest first. */
export const CHANGELOG: { ver: string; notes: string[] }[] = [
  {
    ver: "0.3.34",
    notes: [
      "Settings: Default permission mode (manual, accept edits, plan, auto, bypass permissions)",
      "Settings: Disable auto mode (permissions.disableAutoMode)",
      "Model Settings (per-model): Temperature, Top P, Top K - the router sends them upstream",
      "Fixed custom /model(s), now all models and him context/provider desc, could be synced by ccfg",
      "Added Changelogs screen",
      "Added Ignore MCP in Claude Tools Enable: drops every mcp_ / plugin_ tool from requests (off by default)",
      "CLI improvements",
      "Code optimization"
    ],
  },
  {
    ver: "0.3.33",
    notes: [
      "Technical cleanup, file renames, warning fixes, version sync",
    ],
  },
  {
    ver: "0.3.31-0.3.32",
    notes: [
      "the router also runs under plain Node (node:http bridge), not only Bun",
      "package publish fixes",
    ],
  },
  { ver: "0.3.30", notes: ["full code refactoring into router/ and cli/ modules", "LICENSE added"] },
  {
    ver: "0.3.2",
    notes: [
      "support for Claude Code v2.1.296",
      "router/ module layout, TUI visual improvements",
    ],
  },
  { ver: "0.3.1", notes: ["WebSearch hook - classic WebSearch tool answered by a custom search provider"] },
  { ver: "0.3.0", notes: ["Tools Disable (router tool filter, system-prompt hook, tools catalog)"] },
  { ver: "0.2.1", notes: ["version display, build renamed claude-config -> ccfg"] },
  {
    ver: "0.2.0",
    notes: ["local router for Windows (Anthropic -> OpenAI proxy), scale usage, autostart"],
  },
  { ver: "0.1.0", notes: ["first release: TUI configurator for settings.json (providers, /model list, env flags)"] },
];

export function loadConfig(): Json {
  if (!existsSync(CONFIG_PATH)) return {};
  const raw = readFileSync(CONFIG_PATH, "utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

export function saveConfig(cfg: Json) {
  mkdirSync(dirname(CONFIG_PATH), { recursive: true });
  if (existsSync(CONFIG_PATH)) copyFileSync(CONFIG_PATH, CONFIG_PATH + ".bak");
  const tmp = CONFIG_PATH + ".tmp";
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n");
  renameSync(tmp, CONFIG_PATH);
}

export function withEnv(cfg: Json, fn: (env: Env) => void): Json {
  const next: Json = structuredClone(cfg);
  const env: Env = { ...(next.env ?? {}) };
  fn(env);
  if (Object.keys(env).length) next.env = env;
  else delete next.env;
  return next;
}

export function withPermissions(cfg: Json, fn: (p: Json) => void): Json {
  const next: Json = structuredClone(cfg);
  const p: Json = { ...(next.permissions ?? {}) };
  fn(p);
  if (Object.keys(p).length) next.permissions = p;
  else delete next.permissions;
  return next;
}

export function withLoginHelper(cfg: Json, on: boolean): Json {
  const next: Json = structuredClone(cfg);
  const r = loadRouter();
  const viaRouter = next.env?.ANTHROPIC_BASE_URL === routerUrl(r);
  const tok = viaRouter ? r.token : String(next.env?.ANTHROPIC_AUTH_TOKEN ?? "");
  const safe = /^[\w.-]+$/.test(tok) ? tok : "claude-config";
  if (on) {
    next.apiKeyHelper = `echo ${safe}`;
    if (viaRouter && next.env) {
      delete next.env.ANTHROPIC_AUTH_TOKEN;
      if (!Object.keys(next.env).length) delete next.env;
    }
  } else {
    if (typeof next.apiKeyHelper === "string" && /^echo\s+[\w.-]+$/.test(next.apiKeyHelper))
      delete next.apiKeyHelper;
    if (viaRouter) next.env = { ...(next.env ?? {}), ANTHROPIC_AUTH_TOKEN: r.token };
  }
  return next;
}
