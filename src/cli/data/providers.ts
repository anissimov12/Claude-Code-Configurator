/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/providers.ts (direct providers and their settings.json env) */

import { withEnv, type Env, type Json } from "../../config";

/* MARK: model aliases
*/

// The sonnet / opus / fable / haiku aliases
export const ALIASES = [
  { key: "sonnet", env: "ANTHROPIC_DEFAULT_SONNET_MODEL", name: "Sonnet" },
  { key: "opus", env: "ANTHROPIC_DEFAULT_OPUS_MODEL", name: "Opus" },
  { key: "fable", env: "ANTHROPIC_DEFAULT_FABLE_MODEL", name: "Fable" },
  { key: "haiku", env: "ANTHROPIC_DEFAULT_HAIKU_MODEL", name: "Haiku" },
] as const;

export interface FormValues {
  baseUrl: string;
  apiKey: string;
  model: string; // ANTHROPIC_MODEL (optional: aliases alone can work)
  sonnet: string;
  opus: string;
  fable: string;
  haiku: string;
}

/* MARK: providers
*/

// only providers with an Anthropic-compatible Messages API (Anthropic), maybe im add router, for openAI-Api
export interface Provider {
  id: string;
  name: string;
  kind: "official" | "preset" | "custom";
  baseUrl: string;
  emptyApiKey?: boolean; // OpenRouter wants ANTHROPIC_API_KEY=""
  models: Pick<FormValues, "model" | "sonnet" | "opus" | "fable" | "haiku">;
}

const none = { model: "", sonnet: "", opus: "", fable: "", haiku: "" };
const same = (m: string) => ({ model: "", sonnet: m, opus: m, fable: "", haiku: m });

const OFFICIAL: Provider = {
  id: "anthropic", name: "Anthropic (official)", kind: "official", baseUrl: "", models: none,
};
const CUSTOM: Provider = {
  id: "custom", name: "Custom Endpoint", kind: "custom", baseUrl: "", models: none,
};
export const PROVIDERS: Provider[] = [
  OFFICIAL,
  {
    id: "openrouter", name: "OpenRouter", kind: "preset", emptyApiKey: true,
    baseUrl: "https://openrouter.ai/api",
    models: { model: "", fable: "", sonnet: "", opus: "", haiku: "", },
  },
  {
    id: "deepseek", name: "DeepSeek", kind: "preset",
    baseUrl: "https://api.deepseek.com/anthropic",
    models: same("deepseek-chat"),
  },
  {
    id: "moonshot", name: "Moonshot (Kimi)", kind: "preset",
    baseUrl: "https://api.moonshot.ai/anthropic",
    models: same("kimi-k2-turbo-preview"),
  },
  {
    id: "zai", name: "Z.AI (GLM)", kind: "preset",
    baseUrl: "https://api.z.ai/api/anthropic",
    models: {model: ""},
  },
  {
    id: "minimax", name: "MiniMax", kind: "preset",
    baseUrl: "https://api.minimax.io/anthropic",
    models: same("MiniMax-M2"),
  },
  CUSTOM,
];

const trimSlash = (s: string) => s.replace(/\/+$/, "");

export function detectProvider(env: Env): Provider {
  const url = env.ANTHROPIC_BASE_URL;
  if (!url) return OFFICIAL;
  return (
    PROVIDERS.find((p) => p.kind === "preset" && trimSlash(p.baseUrl) === trimSlash(url)) ??
    CUSTOM
  );
}

export function readForm(env: Env): FormValues {
  return {
    baseUrl: env.ANTHROPIC_BASE_URL ?? "",
    apiKey: env.ANTHROPIC_AUTH_TOKEN ?? "",
    model: env.ANTHROPIC_MODEL ?? "",
    sonnet: env.ANTHROPIC_DEFAULT_SONNET_MODEL ?? "",
    opus: env.ANTHROPIC_DEFAULT_OPUS_MODEL ?? "",
    fable: env.ANTHROPIC_DEFAULT_FABLE_MODEL ?? "",
    // ANTHROPIC_SMALL_FAST_MODEL - the deprecated ancestor of HAIKU
    haiku: env.ANTHROPIC_DEFAULT_HAIKU_MODEL ?? env.ANTHROPIC_SMALL_FAST_MODEL ?? "",
  };
}

export const PROVIDER_ENV = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_SMALL_FAST_MODEL",
  ...ALIASES.map((a) => a.env),
];

export function applyProvider(cfg: Json, p: Provider, v: FormValues): Json {
  return withEnv(cfg, (env) => {
    for (const k of PROVIDER_ENV) delete env[k];

    const set = (k: string, val: string) => {
      if (val.trim()) env[k] = val.trim();
    };
    set("ANTHROPIC_MODEL", v.model);
    for (const a of ALIASES) set(a.env, v[a.key]);

    if (p.kind === "official") {
      if (env.ANTHROPIC_API_KEY === "") delete env.ANTHROPIC_API_KEY;
      return;
    }
    // so the official key is never sent to a third-party provider by accident
    delete env.ANTHROPIC_API_KEY;
    env.ANTHROPIC_BASE_URL = v.baseUrl.trim();
    if (v.apiKey.trim()) env.ANTHROPIC_AUTH_TOKEN = v.apiKey.trim(); // key is optional
    if (p.emptyApiKey) env.ANTHROPIC_API_KEY = "";
  });
}
