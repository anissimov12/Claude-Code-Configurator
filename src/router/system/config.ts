/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { CFG_FILE, DEFAULT_PORT, ROUTER_DIR } from "./paths";
import { rand, str } from "./util";
import type { AnyObj, ModelSampling, RouterConfig, RouterProvider } from "./types";
import { parseWebSearch } from "../websearch";
import { isServerSearchTool } from "../tools/parse";

export const routerUrl = (c: Pick<RouterConfig, "port">) => `http://127.0.0.1:${c.port}`;

export function parseContexts(x: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (x && typeof x === "object")
    for (const [k, v] of Object.entries(x as AnyObj)) {
      const n = Number(v);
      if (k && Number.isFinite(n) && n > 0) out[k] = String(Math.floor(n));
    }
  return out;
}

export function parseNames(x: unknown): string[] {
  const out: string[] = [];
  if (Array.isArray(x))
    for (const v of x) {
      const n = str(v).trim();
      if (n && !out.includes(n)) out.push(n);
    }
  return out;
}

const SAMPLING_KEYS: [keyof ModelSampling, string][] = [
  ["temperature", "temperature"],
  ["topP", "top_p"],
  ["topK", "top_k"],
];

/** per-model sampling numbers: any number (temperature can be 0); empty = not set */
export function parseSampling(x: unknown): Record<string, ModelSampling> | undefined {
  if (!x || typeof x !== "object") return undefined;
  const out: Record<string, ModelSampling> = {};
  for (const [name, row] of Object.entries(x as AnyObj)) {
    if (!name || !row || typeof row !== "object") continue;
    const s: ModelSampling = {};
    for (const [key, rawKey] of SAMPLING_KEYS) {
      const v = (row as AnyObj)[key] ?? (row as AnyObj)[rawKey];
      if (v === undefined || v === null || str(v).trim() === "") continue;
      const n = Number(v);
      if (Number.isFinite(n)) s[key] = String(n);
    }
    if (Object.keys(s).length) out[name] = s;
  }
  return Object.keys(out).length ? out : undefined;
}

export function loadRouter(): RouterConfig {
  let raw: AnyObj = {};
  try {
    if (existsSync(CFG_FILE)) raw = JSON.parse(readFileSync(CFG_FILE, "utf8").trim() || "{}");
  } catch {
    raw = {};
  }
  const providers: RouterProvider[] = (Array.isArray(raw.providers) ? raw.providers : [])
    .filter((p: any) => p && typeof p.id === "string" && p.id)
    .map((p: any) => ({
      id: p.id,
      name: str(p.name) || p.id,
      baseUrl: str(p.baseUrl),
      apiKey: str(p.apiKey),
      maxTokens: str(p.maxTokens),
      models: {
        model: str(p.models?.model),
        sonnet: str(p.models?.sonnet),
        opus: str(p.models?.opus),
        fable: str(p.models?.fable),
        haiku: str(p.models?.haiku),
      },
      contexts: parseContexts(p.contexts),
      probed: (() => {
        const x = parseContexts(p.probed);
        return Object.keys(x).length ? x : undefined;
      })(),
      sampling: parseSampling(p.sampling),
    }));
  const port = Number(raw.port);
  return {
    enabled: raw.enabled === true,
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_PORT,
    token: str(raw.token) || `sk-router-${rand(16)}`,
    active: providers.some((p) => p.id === raw.active) ? raw.active : (providers[0]?.id ?? ""),
    scaleUsage: raw.scaleUsage !== false,
    maxContext: Number(raw.maxContext) >= 1024 ? Math.floor(Number(raw.maxContext)) : 0,
    hideLogin: raw.hideLogin === true,
    suffix1m: raw.suffix1m === true,
    logSystemPrompts: raw.logSystemPrompts === true, // on by default
    disabledTools: parseNames(raw.disabledTools).filter((n) => !isServerSearchTool(n)),
    ignoreMcp: raw.ignoreMcp === true,
    webSearch: parseWebSearch(raw.webSearch),
    providers,
    backup: raw.backup && typeof raw.backup === "object" ? raw.backup : undefined,
  };
}

export function saveRouter(cfg: RouterConfig) {
  mkdirSync(ROUTER_DIR, { recursive: true });
  if (existsSync(CFG_FILE)) copyFileSync(CFG_FILE, CFG_FILE + ".bak");
  const tmp = CFG_FILE + ".tmp";
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 }); // holds API keys
  renameSync(tmp, CFG_FILE);
}

export function makeId(name: string, taken: string[]): string {
  const base =
    name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "provider";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}
