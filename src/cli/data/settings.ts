/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/settings.ts (the plain settings.json env flags and permissions shown in Settings) */

import { withEnv, type Env, type Json } from "../../config";

/* MARK: othr settings
*/

/* `off: "0"` marks a flag that is on by default and turned off by the value, not by
 * deleting the variable (CLAUDE_CODE_ATTRIBUTION_HEADER=0 drops the attribution header). */
export const BOOL_SETTINGS: { key: string; label: string; on?: string; off?: string; privacy?: boolean }[] = [
  { key: "DISABLE_TELEMETRY", label: "Disable telemetry", privacy: true },
  { key: "DISABLE_ERROR_REPORTING", label: "Disable error reporting", privacy: true },
  { key: "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", label: "Disable non-essential traffic", privacy: true },
  { key: "CLAUDE_CODE_ATTRIBUTION_HEADER", label: "Disable attribution header", off: "0", privacy: true },
  { key: "DISABLE_GROWTHBOOK", label: "Disable GrowthBook (feature flags)", privacy: true },
  { key: "CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY", label: "Disable feedback survey", privacy: true },
  { key: "DISABLE_FEEDBACK_COMMAND", label: "Disable feedback commands", privacy: true },
  { key: "DISABLE_AUTOUPDATER", label: "Disable auto-updater" },
  { key: "CLAUDE_CODE_DISABLE_TERMINAL_TITLE", label: "Disable terminal title" },
  { key: "ENABLE_TOOL_SEARCH", label: "Deferred tool loading (ToolSearch)", on: "true", off: "false" }
];
/* what "Privacy: disable everything" covers: the classic trio, the attribution header
 * (an off-style flag - writing "0" is what disables it), GrowthBook, the feedback survey
 * and feedback commands */
export const PRIVACY_FLAGS = BOOL_SETTINGS.filter((s) => s.privacy);

export const NUM_SETTINGS = [
  { key: "CLAUDE_CODE_MAX_OUTPUT_TOKENS", label: "Max output tokens" },
  { key: "MAX_THINKING_TOKENS", label: "Max thinking tokens" },
  { key: "API_TIMEOUT_MS", label: "API timeout (ms)" },
];

export const isOn = (env: Env, k: string) => env[k] === "1" || env[k] === "true";

export const TOOL_SEARCH_ENV = "ENABLE_TOOL_SEARCH";

/** ToolSearch is disabled when either the router list or permissions.deny excludes it. */
export const toolSearchDisabled = (disabledTools: string[], cfg: Json): boolean =>
  disabledTools.includes("ToolSearch") ||
  (Array.isArray(cfg.permissions?.deny) && cfg.permissions.deny.includes("ToolSearch"));

/** Keep the environment flag aligned with the effective ToolSearch state. */
export function withToolSearchEnv(cfg: Json, disabled: boolean): Json {
  return withEnv(cfg, (env) => {
    env[TOOL_SEARCH_ENV] = disabled ? "false" : "true";
  });
}

/* MARK: permissions (settings.json top-level "permissions", not env)
*/
export const DEFAULT_MODES = ["manual", "acceptEdits", "plan", "auto", "bypassPermissions"] as const;
export type DefaultMode = (typeof DEFAULT_MODES)[number];

export const modeLabel = (m: DefaultMode) =>
  m === "acceptEdits" ? "accept edits" : m === "bypassPermissions" ? "bypass permissions" : m;

export function readDefaultMode(cfg: Json): DefaultMode | null {
  const v = cfg.permissions?.defaultMode;
  if (v === "default") return "manual"; // stored by Claude Code itself - same mode, other spelling
  return DEFAULT_MODES.includes(v as DefaultMode) ? (v as DefaultMode) : null;
}

export const cycleMode = (cur: DefaultMode | null, step: number): DefaultMode => {
  const n = DEFAULT_MODES.length;
  const i = cur === null ? 0 : DEFAULT_MODES.indexOf(cur); // unset = Claude's default = manual
  return DEFAULT_MODES[(((i + step) % n) + n) % n];
};

export const autoModeDisabled = (cfg: Json) => cfg.permissions?.disableAutoMode === "disable";
