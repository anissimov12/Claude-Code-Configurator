/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/router/convert/effort.ts (Reasoning Effort Router: Claude Code's /effort -> the model's own ladder)

 * Claude Code asks for one of five levels (output_config.effort: low < medium < high < xhigh < max).
 * A provider model rarely has the same five: it has its own ladder ("minimal,low,medium,high", or just
 * "low,high"). The ladder is typed per model in ccfg (Router -> Reasoning Effort), lowest first; a
 * "none"/"off" entry (no reasoning at all) is not a rung. The levels then land on it by rank:
 *   low -> the lowest rung, medium -> the one above, high -> one above that, xhigh -> one above that,
 *   max -> the top rung; a short ladder simply runs out (the top rung takes over).
 * The chosen rung goes upstream as `reasoning_effort`. No ladder for the model, or no effort in the
 * request (a model Claude Code does not send one for): nothing is added. */

import type { AnyObj } from "../system/types";

export const CLAUDE_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
const NO_REASONING = new Set(["none", "off", "disabled", "false", "0"]);

/** "minimal, low,medium" -> ["minimal","low","medium"]: trimmed, no repeats, no "none"-like entries */
export function parseLadder(s: string | undefined): string[] {
  const out: string[] = [];
  for (const part of (s ?? "").split(/[,;\s]+/)) {
    const v = part.trim();
    if (v && !NO_REASONING.has(v.toLowerCase()) && !out.includes(v)) out.push(v);
  }
  return out;
}

/** the level Claude Code asked for, or null (no effort in the request) */
export function requestedEffort(body: AnyObj): string | null {
  const e = body.output_config?.effort;
  return typeof e === "string" && (CLAUDE_LEVELS as readonly string[]).includes(e.toLowerCase()) ? e.toLowerCase() : null;
}

/** the rung a Claude level lands on, or null for an empty ladder / an unknown level */
export function pickRung(level: string, ladder: string[]): string | null {
  const i = (CLAUDE_LEVELS as readonly string[]).indexOf(level);
  if (i < 0 || !ladder.length) return null;
  return level === "max" ? ladder[ladder.length - 1]! : ladder[Math.min(i, ladder.length - 1)]!;
}

export type EffortRoute = { asked: string | null; sent: string | null };

/** what to ask upstream for this request: `asked` is what Claude Code sent, `sent` the rung (null = nothing) */
export function routeEffort(body: AnyObj, ladderText: string | undefined): EffortRoute {
  const asked = requestedEffort(body);
  const ladder = parseLadder(ladderText);
  return { asked, sent: asked && ladder.length ? pickRung(asked, ladder) : null };
}
