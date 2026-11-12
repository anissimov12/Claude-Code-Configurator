/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/context.ts (telling Claude Code the real context window of a custom model ID) */

import { withEnv, type Json } from "../../config";
import { knownContext, type RouterConfig } from "../../router";
import { fmtTokens, readPicker, splitModel } from "./picker";

export const WINDOW_ENV = "CLAUDE_CODE_MAX_CONTEXT_TOKENS";
export const NO_1M_ENV = "CLAUDE_CODE_DISABLE_1M_CONTEXT";

const WINDOW_1M = 1_000_000;

export function activeModel(cfg: Json): string {
  const envModel = String(cfg.env?.ANTHROPIC_MODEL ?? "").trim();
  if (envModel) return envModel;
  const setting = String(cfg.model ?? "").trim();
  if (setting) return setting;
  return (readPicker(cfg).options[0]?.model ?? "").trim();
}

export const recognizableId = (model: string) => /claude|sonnet|opus|fable|haiku/i.test(model);

export function windowToDeclare(cfg: Json, r: RouterConfig): number {
  if (!r.declareWindow) return 0;
  if (r.maxContext > 0) return r.maxContext;
  const s = splitModel(activeModel(cfg), r.providers);
  if (!s.provider || recognizableId(s.id)) return 0;
  return knownContext(s.provider, s.id);
}

export const needs1mHold = (window: number, suffix1m: boolean) =>
  window > 0 && window < WINDOW_1M && suffix1m;

export function declareWindowEnv(cfg: Json, window: number, suffix1m: boolean): Json {
  return withEnv(cfg, (e) => {
    if (window > 0) {
      e[WINDOW_ENV] = String(window);
      if (needs1mHold(window, suffix1m)) e[NO_1M_ENV] = "1";
      else delete e[NO_1M_ENV];
    } else {
      delete e[WINDOW_ENV];
      delete e[NO_1M_ENV];
    }
  });
}

export function syncDeclaredWindow(cfg: Json, r: RouterConfig): Json | null {
  const next = declareWindowEnv(cfg, windowToDeclare(cfg, r), r.suffix1m);
  const a = cfg.env ?? {};
  const b = next.env ?? {};
  return a[WINDOW_ENV] === b[WINDOW_ENV] && a[NO_1M_ENV] === b[NO_1M_ENV] ? null : next;
}

export const fmtWindow = (n: number) => fmtTokens(n);
