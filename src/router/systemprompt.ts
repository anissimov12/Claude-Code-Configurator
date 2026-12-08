/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/router/systemprompt.ts (the System Prompt hook: replacing Claude Code's system prompt) */

import { createHash } from "node:crypto";
import { readSeenPrompt, writeSeenPrompt } from "./system/config";
import { systemText } from "./convert/request";
import type { AnyObj, RouterConfig, SystemPromptConfig } from "./system/types";

/** rough token estimate of a text - the same chars / 4 the router uses for usage reporting */
export const estTokens = (text: string) => Math.ceil(text.length / 4);

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");

/**
 * The prompt the hook sends ("" = nothing to send: an empty buffer is not a replacement).
 * Lean mode is decided in the TUI: applying Lean stores the lean text into `custom` first, so
 * `custom` - not `useLean` - is what travels here. The compiled binary cannot read project-root
 * files, the stored copy keeps source runs and shipped builds sending the same prompt.
 */
export const promptToSend = (sp: SystemPromptConfig) => (sp.enabled ? sp.custom.trim() : "");

/**
 * Replace body.system with our prompt when the hook is on and a prompt is saved.
 * Reports what it replaced, so the handler can log the request honestly.
 */
export function applySystemPrompt(
  body: AnyObj,
  sp: SystemPromptConfig,
): { body: AnyObj; replaced: boolean; sentChars: number } {
  const text = promptToSend(sp);
  if (!text) return { body, replaced: false, sentChars: systemText(body.system).length };
  return {
    body: { ...body, system: [{ type: "text", text }] },
    replaced: true,
    sentChars: text.length,
  };
}

/* the hash of what is stored in last-system-prompt.txt ("" = not read yet): the router is the only
 * writer, so after the first read a stable prompt costs one sha1 and no file access at all */
let storedSha: string | null = null;

/**
 * Persist what Claude Code actually sent (before any replacement) into last-system-prompt.txt, so
 * "Edit System Prompt" can start from the live prompt. Writes only when the text differs from
 * what is already stored. A file of its own, not router.json: that one holds the API keys and
 * the configurator saves it whole, so a prompt recorded into it was lost on the next save.
 */
export function recordSystemPrompt(observed: string): void {
  if (!observed) return;
  const want = sha1(observed);
  if (storedSha === null) storedSha = sha1(readSeenPrompt());
  if (storedSha === want) return;
  try {
    writeSeenPrompt(observed);
    storedSha = want;
  } catch {}
}
