/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/statusline.ts (the statusline plugin's settings file + the Anthropic-subscription check)

 * ~/.ccfg/statusline.json is the whole contract with plugins/statusline: the plugin re-reads it
 * by mtime on every draw, so a change lands without restarting Claude Code. A missing file or
 * key means the default (everything on). It sits in ccfg's own data folder with the other
 * ccfg data (see router/system/paths.ts). */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CCFG_DIR } from "../../router";

export const STATUSLINE_FILE = join(CCFG_DIR, "statusline.json");

export type UsageWindow = "five_hour" | "seven_day" | "both";
export type StatuslineConfig = {
  /** (used/total) of the context window */
  context: boolean;
  /** the subscription's usage percent, inside the same brackets */
  usage: boolean;
  usageWindow: UsageWindow;
  /** the model's title after the brackets */
  model: boolean;
  /** the reasoning effort after the model title (`· ◐ Medium`) */
  effort: boolean;
  /** cut the engine's key hints (esc to interrupt, ctrl+c to copy, ...) off the line */
  hideHints: boolean;
};

export const STATUSLINE_DEFAULT: StatuslineConfig = {
  context: true,
  usage: true,
  usageWindow: "five_hour",
  model: true,
  effort: true,
  hideHints: false,
};

export const WINDOW_ORDER: UsageWindow[] = ["five_hour", "seven_day", "both"];
export const windowLabel = (w: UsageWindow) =>
  w === "five_hour" ? "5-hour window" : w === "seven_day" ? "7-day window" : "both windows";

export function loadStatusline(file = STATUSLINE_FILE): StatuslineConfig {
  try {
    const j = JSON.parse(readFileSync(file, "utf8")) as Partial<StatuslineConfig>;
    return {
      context: j.context !== false,
      usage: j.usage !== false,
      usageWindow: j.usageWindow === "seven_day" || j.usageWindow === "both" ? j.usageWindow : "five_hour",
      model: j.model !== false,
      effort: j.effort !== false,
      hideHints: j.hideHints === true,
    };
  } catch {
    return { ...STATUSLINE_DEFAULT };
  }
}

/** atomic save (.tmp → rename), like every other ccfg file */
export function saveStatusline(cfg: StatuslineConfig, file = STATUSLINE_FILE): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n");
  renameSync(tmp, file);
}
