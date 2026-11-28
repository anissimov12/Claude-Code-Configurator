/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/sp.ts (the System Prompt hook: what to send, what to show, what to save) */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_SYSTEM_PROMPT, LEAN_SYSTEM_PROMPT } from "../../config";
import { estTokens, type RouterConfig } from "../../router";
import { fmtTokens } from "./picker";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** an author's copy of the lean text, read when running from source ("" = not there) */
const SYSTEM_TXT = join(ROOT, "system.txt");
/** an author's copy of "Edit System Prompt"'s starting text ("" = not there) */
const DEFAULT_TXT = join(ROOT, "default.txt");

/** read a root-level *.txt, CRLF-normalized; "" = the file is not there */
function readRootTxt(path: string): string {
  try {
    const raw = readFileSync(path, "utf8");
    if (raw.trim()) return raw.replace(/\r\n/g, "\n");
  } catch {}
  return "";
}

/**
 * The shortened prompt to offer as Lean: the author's copy when it is in the project root
 * (running from source reads it, so edits to it take effect without a rebuild), otherwise the
 * copy embedded in src/config.ts - the compiled binary runs from its virtual FS and always
 * uses that copy. "" = nothing to lean to yet - the hook then has nothing to send.
 */
export function leanPrompt(): string {
  return readRootTxt(SYSTEM_TXT) || LEAN_SYSTEM_PROMPT;
}

/**
 * The starting text of "Edit System Prompt" when nothing was saved yet: the author's copy when
 * it is in the project root (read when running from source), else the embedded copy of the same
 * in src/config.ts. The condensed Claude Code prompt - the editor opens with it, and only a
 * Save makes it what the router sends. It is NOT the Lean text: lean is a separate choice.
 */
export function defaultPrompt(): string {
  return readRootTxt(DEFAULT_TXT) || DEFAULT_SYSTEM_PROMPT;
}

/** the prompt the router sends when the hook is on ("" = nothing saved yet, pass through) */
export const promptToSend = (r: RouterConfig) =>
  r.systemPrompt.enabled
    ? (r.systemPrompt.useLean ? leanPrompt() : r.systemPrompt.custom.trim())
    : "";

/** what "Edit System Prompt" opens with: the saved prompt first, else the default text */
export const editorSeed = (r: RouterConfig) => r.systemPrompt.custom || defaultPrompt();

/* the editor holds one string per line; any \r (CRLF or a lone Mac-style one) becomes \n, so no
 * raw \r can ever reach the terminal - it would move the cursor back to column 0 and let the
 * next rendered row overwrite the previous one (lines vanish or glue together) */
export const toLines = (text: string): string[] => text.replace(/\r\n?/g, "\n").split("\n");
export const fromLines = (lines: string[]): string => lines.join("\n");

/** the stats above the editor: ~tok, chars, lines */
export const spStats = (text: string) => {
  const lines = toLines(text);
  return {
    tok: estTokens(text),
    chars: text.length,
    lines: lines.length,
  };
};

/**
 * Write the prompt the hook should send. lean=true stores the current lean text into `custom`
 * (so what the router sends is visible and editable afterwards); lean=false stores `custom`.
 * Returns the next router.json; the caller saves it.
 */
export function applySpSave(
  r: RouterConfig,
  opts: { lean: boolean; custom: string },
): RouterConfig {
  const sp = { ...r.systemPrompt };
  if (opts.lean) {
    sp.useLean = true;
    sp.custom = leanPrompt();
  } else {
    sp.useLean = false;
    sp.custom = opts.custom;
  }
  return { ...r, systemPrompt: sp };
}

/** the size of Claude Code's own prompt, as far as the router has seen it */
export const lastSeenStats = (r: RouterConfig) => {
  const seen = r.lastSeenSystemPrompt ?? "";
  return { tok: estTokens(seen), chars: seen.length };
};

/** the one-line summary the Router menu shows next to the "System Prompt" item */
export const spSummary = (r: RouterConfig): string => {
  const sp = r.systemPrompt;
  if (!sp.enabled) return "off";
  const text = sp.useLean ? leanPrompt() : sp.custom.trim();
  return text ? `${sp.useLean ? "lean" : "custom"} · ~${fmtTokens(estTokens(text))} tok` : "nothing saved yet";
};

/** a one-line preview of the recorded Claude Code prompt */
export const lastSeenPreview = (r: RouterConfig, columns: number): string => {
  const seen = (r.lastSeenSystemPrompt ?? "").replace(/\r\n/g, "\n");
  if (!seen.trim()) return "nothing recorded yet - let Claude Code make one request through the router";
  const first = seen.split("\n").find((l) => l.trim()) ?? "";
  return first.length > columns ? `${first.slice(0, columns - 1)}…` : first;
};
