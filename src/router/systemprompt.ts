/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/router/systemprompt.ts (the System Prompt hook: replacing Claude Code's system prompt) */

import { createHash } from "node:crypto";
import { loadRouter, saveRouter } from "./system/config";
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

/**
 * Persist what Claude Code actually sent (before any replacement) into router.json, so
 * "Edit System Prompt" can start from the live prompt. Writes only when the text differs
 * from what is already stored, so a stable prompt costs nothing after the first request.
 */
export function recordSystemPrompt(cfg: RouterConfig, observed: string): void {
  if (!observed) return;
  const want = sha1(observed);
  if (sha1(cfg.lastSeenSystemPrompt ?? "") === want) return;
  try {
    const fresh = loadRouter(); // re-read first: the file may have changed since this cfg was read
    if (sha1(fresh.lastSeenSystemPrompt ?? "") === want) return; // someone else already stored it
    fresh.lastSeenSystemPrompt = observed;
    saveRouter(fresh);
  } catch {}
}
