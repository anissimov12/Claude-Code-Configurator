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

export const APP_VERSION = "0.3.30"; // injected at build time via package.json version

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
