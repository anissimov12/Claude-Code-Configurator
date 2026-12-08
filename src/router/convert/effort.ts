/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/router/convert/effort.ts (Reasoning Effort Router: Claude Code's /effort -> the model's own ladder)

 * Claude Code asks for one of five levels (output_config.effort: low < medium < high < xhigh < max).
 * A provider model rarely has the same five: it has its own ladder ("minimal,low,medium,high", or just
 * "low,high"). In ccfg (Router -> Reasoning Effort -> Effort Settings) the person types the value for
 * each of the five levels; ccfg stores them as a ladder, lowest first, and the same value may repeat
 * ("low,low,low,high,high"). A blank level takes the one below it. A "none"/"off" entry (no reasoning
 * at all; Advanced) is not a rung. An old, shorter ladder still works - the levels land on it by rank:
 *   low -> the lowest rung, medium -> the one above, high -> one above that, xhigh -> one above that,
 *   max -> the top rung; a short ladder simply runs out (the top rung takes over).
 * The chosen rung goes upstream as `reasoning_effort`. No ladder for the model, or no effort in the
 * request (a model Claude Code does not send one for): nothing is added. */

import type { AnyObj, ModelThinking } from "../system/types";

export const CLAUDE_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
/** entries that mean "no reasoning": never a rung. "none"/"off"/"disabled" are kept as the OFF value
 *  (sent when Claude Code turns thinking off); "false"/"0" are not valid effort strings and are dropped */
const OFF_VALUES = new Set(["none", "off", "disabled"]);
const NO_REASONING = new Set([...OFF_VALUES, "false", "0"]);

const entries = (s: string | undefined) =>
  (s ?? "").split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

/** "minimal, low,medium" -> ["minimal","low","medium"]: trimmed, no "none"-like entries; repeats stay
 *  (they are the position of a level: "low,low,high" sends low for low and medium) */
export function parseLadder(s: string | undefined): string[] {
  return entries(s).filter((v) => !NO_REASONING.has(v.toLowerCase()));
}

/** the value that switches reasoning off ("none" / "off" / "disabled" typed in the ladder), or null */
export function offValue(s: string | undefined): string | null {
  return entries(s).find((v) => OFF_VALUES.has(v.toLowerCase())) ?? null;
}

/** the text that is stored: the rungs (repeats kept) plus (once) the OFF value, in the order typed */
export function normalizeLadder(s: string | undefined): string {
  const out: string[] = [];
  let off = false;
  for (const v of entries(s)) {
    if (OFF_VALUES.has(v.toLowerCase())) {
      if (!off) out.push(v), (off = true);
    } else if (!NO_REASONING.has(v.toLowerCase())) out.push(v);
  }
  return out.join(",");
}

/** one typed effort value: a single word, not a "no reasoning" one (that is Advanced -> thinking off) */
export const isEffortValue = (v: string) => /^[^\s,;]+$/.test(v) && !NO_REASONING.has(v.toLowerCase());

/** the five values a stored ladder gives the levels low..max ("" for all of them = no ladder) */
export function levelsOf(ladderText: string | undefined): string[] {
  const ladder = parseLadder(ladderText);
  return CLAUDE_LEVELS.map((l) => pickRung(l, ladder) ?? "");
}

/** The ladder text for five typed values (low..max, blanks allowed): a blank level takes the nearest
 *  one below it (a leading blank, the first one typed); repeats are kept. All blank = no rungs. `off`
 *  is the value sent when thinking is turned off (empty = none). */
export function composeLadder(levels: string[], off = ""): string {
  const typed = CLAUDE_LEVELS.map((_, i) => (levels[i] ?? "").trim());
  const first = typed.find(Boolean) ?? "";
  let prev = first;
  const rungs = first ? typed.map((v) => (prev = v || prev)) : [];
  return [...rungs, off.trim()].filter(Boolean).join(",");
}

/** a per-model setting (efforts / sampling / thinking): the exact name, then case-insensitively and
 *  without a [1m] suffix - the way context windows are looked up */
export function byModel<T>(rec: Record<string, T> | undefined, model: string): T | undefined {
  if (!rec) return undefined;
  if (Object.hasOwn(rec, model)) return rec[model];
  const want = model.trim().replace(/\[1m\]$/i, "").toLowerCase();
  for (const [k, v] of Object.entries(rec)) if (k.trim().replace(/\[1m\]$/i, "").toLowerCase() === want) return v;
  return undefined;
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

/** what Claude Code says about thinking: "disabled" (turned off), "enabled" (a budget), "adaptive", or null */
export function thinkingMode(body: AnyObj): "disabled" | "enabled" | "adaptive" | null {
  const t = body.thinking?.type;
  return t === "disabled" || t === "enabled" || t === "adaptive" ? t : null;
}

/** the numeric thinking budget Claude Code asked for (thinking.type "enabled"), or null */
export function requestedBudget(body: AnyObj): number | null {
  const n = Number(body.thinking?.budget_tokens);
  return thinkingMode(body) === "enabled" && Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

export type EffortRoute = { asked: string | null; sent: string | null; thinkingOff: boolean };

/** what to ask upstream for this request: `asked` is what Claude Code sent, `sent` the rung (null = nothing).
 *  With thinking turned off no rung is sent (a rung would switch reasoning back on): the ladder's OFF
 *  value goes instead, when it has one. */
export function routeEffort(body: AnyObj, ladderText: string | undefined): EffortRoute {
  const asked = requestedEffort(body);
  const thinkingOff = thinkingMode(body) === "disabled";
  if (thinkingOff) return { asked, sent: offValue(ladderText), thinkingOff };
  const ladder = parseLadder(ladderText);
  return { asked, sent: asked && ladder.length ? pickRung(asked, ladder) : null, thinkingOff };
}

/** the params nobody may overwrite through a "budget parameter" */
const PROTECTED = new Set(["model", "messages", "stream", "stream_options", "tools", "tool_choice", "max_tokens", "max_completion_tokens", "reasoning_effort"]);
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);
const PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/** "thinking_budget_tokens" or a dotted path ("reasoning.max_tokens"); anything else is rejected (null) */
export function parseParamPath(s: string | undefined): string | null {
  const v = (s ?? "").trim();
  if (!PATH.test(v)) return null;
  const parts = v.split(".");
  return parts.some((x) => UNSAFE.has(x)) || PROTECTED.has(parts[0]!) ? null : v;
}

/** req[path] = value; a dotted path builds (or extends) nested objects */
export function setPath(req: AnyObj, path: string, value: unknown) {
  const parts = path.split(".");
  let o = req;
  for (const k of parts.slice(0, -1)) {
    if (!o[k] || typeof o[k] !== "object" || Array.isArray(o[k])) o[k] = {};
    o = o[k];
  }
  o[parts[parts.length - 1]!] = value;
}

export type BudgetRoute = { param: string; tokens: number } | null;

/** The thinking-block limit for this request: the model's override, else the budget Claude Code sent.
 *  null = nothing goes (no parameter named, thinking turned off, or no number to send - adaptive
 *  thinking carries no budget). `maxOut` is the request's output cap (0 = none): the budget stays
 *  under it, the way Anthropic itself requires. */
export function routeBudget(body: AnyObj, cfg: ModelThinking | undefined, maxOut: number): BudgetRoute {
  const param = parseParamPath(cfg?.param);
  if (!param || thinkingMode(body) === "disabled") return null;
  const manual = Number(cfg?.budget);
  let tokens = Number.isFinite(manual) && manual >= 1 ? Math.floor(manual) : (requestedBudget(body) ?? 0);
  if (tokens < 1) return null;
  if (maxOut > 1) tokens = Math.min(tokens, maxOut - 1);
  return { param, tokens };
}
