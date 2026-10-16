/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/settings.ts (the plain settings.json env flags shown in Settings) */

import type { Env } from "../../config";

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
