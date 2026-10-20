/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import type { WebSearchConfig } from "../websearch";

export type AnyObj = Record<string, any>;

export type ImportResult =
  | { ok: true; count: number }
  | { ok: false; reason: "missing" | "empty" | "no-tools" | "unreadable"; detail?: string };

export const ALIAS_KEYS = ["sonnet", "opus", "fable", "haiku"] as const;
export type AliasKey = (typeof ALIAS_KEYS)[number];

export interface RouterModels {
  model: string; // primary (fallback) model
  sonnet: string;
  opus: string;
  fable: string;
  haiku: string;
}

/** manual sampling knobs for one model, sent upstream as-is ("" = not set) */
export interface ModelSampling {
  temperature?: string;
  topP?: string;
  topK?: string;
}

export interface RouterProvider {
  id: string; // used in "id,model"
  name: string;
  baseUrl: string; // OpenAI-compatible, up to /v1
  apiKey: string;
  maxTokens: string; // optional cap for max_tokens ("" = no cap)
  models: RouterModels;
  /** manual context window per model name, in tokens (empty = ask the provider) */
  contexts: Record<string, string>;
  /** context window last reported by the provider (written by the router; manual contexts wins) */
  probed?: Record<string, string>;
  /** manual sampling per model name (Model Settings in the /model editor) */
  sampling?: Record<string, ModelSampling>;
}

export interface RouterConfig {
  enabled: boolean;
  port: number;
  token: string; // what Claude Code sends as ANTHROPIC_AUTH_TOKEN
  active: string; // fallback provider id (the real active one follows the chosen model)
  /** report token usage relative to the model's real context window */
  scaleUsage: boolean;
  /** hard cap on the context window of every model, in tokens (0 = no cap) */
  maxContext: number;
  /** keep an apiKeyHelper in settings.json so Claude Code does not nag "Not logged in" */
  hideLogin: boolean;
  /** (Beta) add [1m] to bound models in /model: Claude Code then shows the real window */
  suffix1m: boolean;
  /** write the full system prompt of every Claude Code request to system-prompts.log */
  logSystemPrompts: boolean;
  /** tools that are NOT forwarded to the model (Claude Code never sees them as unavailable, the model just cannot call them) */
  disabledTools: string[];
  /** drop every MCP / plugin tool (mcp_..., plugin_...) from requests - off unless turned on in the tools screen */
  ignoreMcp: boolean;
  /** WebSearch hook: Claude Code's web_search server-tool calls are answered via a search provider */
  webSearch: WebSearchConfig;
  providers: RouterProvider[];
  /** settings.json env values that were replaced while the router is on */
  backup?: Record<string, string>;
}
