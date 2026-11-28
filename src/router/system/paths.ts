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
export const VBS_FILE = join(ROUTER_DIR, "autostart.vbs");
export const APP_ID = "claude-config-router";
export const DEFAULT_PORT = 3456;
