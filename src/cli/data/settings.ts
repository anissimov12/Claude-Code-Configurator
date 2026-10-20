/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/settings.ts (the plain settings.json env flags and permissions shown in Settings) */

import type { Env, Json } from "../../config";

/* MARK: othr settings
*/

export const BOOL_SETTINGS = [
  { key: "DISABLE_TELEMETRY", label: "Disable telemetry" },
  { key: "DISABLE_ERROR_REPORTING", label: "Disable error reporting" },
  { key: "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", label: "Disable non-essential traffic" },
  { key: "DISABLE_AUTOUPDATER", label: "Disable auto-updater" },
];
export const PRIVACY_KEYS = BOOL_SETTINGS.slice(0, 3).map((s) => s.key);

export const NUM_SETTINGS = [
  { key: "CLAUDE_CODE_MAX_OUTPUT_TOKENS", label: "Max output tokens" },
  { key: "MAX_THINKING_TOKENS", label: "Max thinking tokens" },
  { key: "API_TIMEOUT_MS", label: "API timeout (ms)" },
];

export const isOn = (env: Env, k: string) => env[k] === "1" || env[k] === "true";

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
