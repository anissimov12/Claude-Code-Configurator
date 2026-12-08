/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { homedir } from "node:os";
import { join } from "node:path";

export const ROUTER_DIR = join(homedir(), ".claude-config");
export const CFG_FILE = join(ROUTER_DIR, "router.json");
export const LOG_FILE = join(ROUTER_DIR, "router.log");
/** every system prompt Claude Code sends, in full (see logSystemPrompt) */
export const SYSTEM_LOG_FILE = join(ROUTER_DIR, "system-prompts.log");
/** every tool Claude Code ever announced (name -> sizes); feeds the "Claude Tools Hooker" screen */
export const TOOLS_FILE = join(ROUTER_DIR, "tools-catalog.json");
export const PID_FILE = join(ROUTER_DIR, "router.pid");
export const ACTIVE_FILE = join(ROUTER_DIR, "router.active"); // id of the provider the last chosen model belongs to
export const FACTORS_FILE = join(ROUTER_DIR, "tok-factors.json"); // learned chars→tokens factors (see network/context.ts)
/* what the router LEARNS while it serves requests lives in files of its own, not in router.json: the
 * configurator saves router.json whole from the snapshot it loaded, which used to wipe these, and
 * the router used to rewrite the file holding the API keys on every new prompt / probed window */
export const SEEN_PROMPT_FILE = join(ROUTER_DIR, "last-system-prompt.txt"); // the prompt Claude Code really sent (for the SP editor)
export const PROBED_FILE = join(ROUTER_DIR, "probed.json"); // provider id -> model -> context window the provider reported
export const TRAY_SCRIPT = join(ROUTER_DIR, "tray.ps1"); // the Windows tray icon of the router (see system/tray.ts)
export const VBS_FILE =join(ROUTER_DIR, "autostart.vbs");
export const APP_ID = "claude-config-router";
export const DEFAULT_PORT = 3456;
/** the last update check (see src/cli/data/update.ts): when it ran and the newest release it saw */
export const UPDATE_FILE = join(ROUTER_DIR, "update-check.json");
