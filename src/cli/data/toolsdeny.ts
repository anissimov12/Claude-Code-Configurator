/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/toolsdeny.ts (Claude Tools Disable: tool names in settings.json permissions.deny) */

import type { Json } from "../../config";

/* A bare tool name in permissions.deny ("Bash", "WebFetch") removes the tool from the model's
 * list altogether - that is the whole feature. Rules with arguments ("Bash(rm *)") are the user's
 * own permission rules: they are never listed here and never rewritten. */
const BARE = /^[A-Za-z][\w]*$/;

export const isBareTool = (rule: unknown): rule is string => typeof rule === "string" && BARE.test(rule);

const denyList = (cfg: Json): unknown[] => (Array.isArray(cfg.permissions?.deny) ? cfg.permissions.deny : []);

/** tool names currently denied (bare rules only) */
export const deniedTools = (cfg: Json): string[] => denyList(cfg).filter(isBareTool);

/** the new deny list: every foreign rule kept as is, bare tool names replaced by `tools` */
export function withDeniedTools(cfg: Json, tools: string[]): unknown[] {
  return [...denyList(cfg).filter((r) => !isBareTool(r)), ...new Set(tools)];
}
