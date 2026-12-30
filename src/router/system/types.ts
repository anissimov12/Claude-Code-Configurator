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

/** the thinking-block limit of one model: which upstream parameter carries it and (optionally) a fixed value */
export interface ModelThinking {
  /** upstream body parameter, e.g. "thinking_budget_tokens" or a dotted path "reasoning.max_tokens";
   *  empty = the budget is not sent */
  param?: string;
  /** tokens; empty = the budget Claude Code asked for (thinking.budget_tokens) */
  budget?: string;
}

export interface RouterProvider {
  id: string; // used in "id,model"
  name: string;
  baseUrl: string; // OpenAI-compatible, up to /v1
  apiKey: string;
  maxTokens: string; // optional cap for max_tokens ("" = no cap)
  /** a provider with house rules for its clients (extra request headers): see network/upstream.ts */
  kind?: "opencode-go";
  models: RouterModels;
  /** manual context window per model name, in tokens (empty = ask the provider) */
  contexts: Record<string, string>;
  /** context window last reported by the provider (written by the router; manual contexts wins) */
  probed?: Record<string, string>;
  /** manual sampling per model name (Model Settings in the /model editor) */
  sampling?: Record<string, ModelSampling>;
  /** reasoning ladder per model name, lowest first ("minimal,low,medium,high"): the targets of the
   *  Reasoning Effort Router (Router -> Reasoning Effort). No row = nothing is sent for that model. */
  efforts?: Record<string, string>;
  /** thinking-block limit per model name (Router -> Reasoning Effort): sent while the Reasoning Effort Router is on */
  thinking?: Record<string, ModelThinking>;
}

/** one fake model ID of the Claude Desktop mode: it stands for a real model of a provider */
export interface DesktopAlias {
  /** the fake model ID the user types into Claude Code Desktop: claude-<hash> */
  id: string;
  /** ids this row carried before its pair was edited (the hash follows the pair). Claude Desktop
   *  keeps the ID once written into its Model list, so they still resolve - to this row now. */
  ids?: string[];
  /** id of the router provider the real model lives on */
  provider: string;
  /** the real model ID of that provider */
  model: string;
}

/** (BETA) Claude Desktop Router: fake "claude-..." model IDs the router resolves back */
export interface DesktopConfig {
  enabled: boolean;
  aliases: DesktopAlias[];
}

/**
 * System Prompt hook: when on, the router replaces the system prompt Claude Code sends with
 * one of ours - the shortened Lean version, or the text typed into "Edit System Prompt" (both
 * texts live in src/config.ts; a source run may pick up the author's copies from the project
 * root). The router records what Claude Code really sends regardless of the hook, so the editor
 * can start from the live prompt.
 */
export interface SystemPromptConfig {
  /** off = Claude Code's own prompt passes through untouched */
  enabled: boolean;
  /** on = send the Lean version; off = send `custom` */
  useLean: boolean;
  /** the prompt edited in "Edit System Prompt" ("" = nothing saved yet) */
  custom: string;
}

export interface UiConfig {
  disableBadges: boolean;
  disableNotes: boolean;
  hideDesktop: boolean;
  ignoreUpdate: boolean;
  /** the main menu's last row: false = "Credits" (default), true = "Show current config"; ←/→ on the row flip it */
  configRow: boolean;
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
  /** Claude models (bare `sonnet`/`opus`/`haiku`/`claude-...` names, no `provider,` binding) go to
   *  Anthropic untouched, on the user's own subscription login; `provider,model` rows still go to the
   *  providers. Needs the login: settings.json then carries no router key, only the x-ccfg-token header. */
  claudePassthrough: boolean;
  /** where passthrough requests go ("" = https://api.anthropic.com) */
  anthropicUrl?: string;
  /** keep an apiKeyHelper in settings.json so Claude Code does not nag "Not logged in" */
  hideLogin: boolean;
  /** Windows autostart choice as the user left it in the Autostart row (undefined = never decided);
   *  router on/off respects it, so toggling the router no longer overwrites the row's setting */
  autostart?: boolean;
  /** Windows: the running router shows an icon in the notification area (tray). On unless turned off in
   *  the Tray icon row; the router starts it with itself, the icon watches this value and goes away at once */
  tray: boolean;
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
  /** (BETA) Claude Desktop Router: model IDs of the form claude-<hash> the router resolves back */
  desktop: DesktopConfig;
  /** System Prompt hook: replace Claude Code's system prompt with ours */
  systemPrompt: SystemPromptConfig;
  /** Reasoning Effort Router: Claude Code's /effort level is mapped onto each model's own ladder
   *  (RouterProvider.efforts) and sent upstream as reasoning_effort. Off = no effort is sent. */
  effortRouting: boolean;
  /** Settings -> TUI: interface switches (ccfg only; the router itself ignores them) */
  ui: UiConfig;
  /** the last system prompt Claude Code actually sent (the editor starts from it) */
  lastSeenSystemPrompt?: string;
  /** the Welcome setup is under way (written by its saves, cleared when it ends): a Ctrl+C in the
   *  middle brings the setup back on the next start, with everything set so far kept */
  setupPending?: boolean;
  providers: RouterProvider[];
  /** settings.json env values that were replaced while the router is on */
  backup?: Record<string, string>;
  /** the apiKeyHelper token settings.json carried when the router took over (""/absent = none);
   *  turning the router off hands it back, so hiding the login notice never loses the provider key */
  backupHelper?: string;
}
