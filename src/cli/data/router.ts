/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/router.ts (what the router takes over in settings.json while it is on) */

import { isOurApiKeyHelper, ourApiKeyHelperToken, withEnv, type Json } from "../../config";
import { readActiveId, routerUrl, type RouterConfig } from "../../router";
import { PROVIDER_ENV } from "./providers";

// everything the router takes over in settings.json while it is on
export const ROUTER_ENV = [...PROVIDER_ENV, "ANTHROPIC_API_KEY"];

/* The two settings.json variables the removed "Context window declaration" used to write. The
 * declaration brought nothing that "Scale usage" does not do already (the router scales the
 * token counts against the model's real window itself), and its value went stale the moment the
 * picked model or its probed window changed. ccfg no longer writes either variable and clears a
 * leftover on its launch, on every settings.json save and on the router-off restore. */
export const LEGACY_WINDOW_ENVS = ["CLAUDE_CODE_MAX_CONTEXT_TOKENS", "CLAUDE_CODE_DISABLE_1M_CONTEXT"];

export function stripLegacyWindowEnv(cfg: Json): Json {
  const env = cfg.env ?? {};
  if (!LEGACY_WINDOW_ENVS.some((k) => env[k] !== undefined)) return cfg; // the usual case: nothing to do
  return withEnv(cfg, (e) => {
    for (const k of LEGACY_WINDOW_ENVS) delete e[k];
  });
}

/* Mixed mode (claudePassthrough) keeps the user's own Claude login: settings.json then carries NO key
 * (no ANTHROPIC_AUTH_TOKEN, no apiKeyHelper - either would switch Claude Code to key auth). The router
 * is told apart by a header Claude Code adds to every request, through ANTHROPIC_CUSTOM_HEADERS
 * (newline-separated "Name: Value" lines). Only the x-ccfg-token line is ours: the user's own lines
 * stay, and turning the router off removes just that one. */
const CUSTOM_HEADERS = "ANTHROPIC_CUSTOM_HEADERS";
const otherHeaders = (v: unknown): string[] =>
  String(v ?? "")
    .split(/\r?\n/)
    .filter((l) => l.trim() && !/^\s*x-ccfg-token\s*:/i.test(l));

/* the key may also live in apiKeyHelper ("echo <token>"), not only in env: an older build could
 * leave it there, and "Hide Not logged in notice" puts it there on purpose. Take-over and
 * restore must cover that second path, otherwise hiding the login notice loses the provider key
 * when the router is turned off. What is handed back is always "echo <token>" - commit() then
 * moves it to env.ANTHROPIC_AUTH_TOKEN or keeps it as the helper, whichever single path the
 * "Hide" flag says (that normalization runs on every save). A helper of any other shape is the
 * user's own command: the router never owns it, never backs it up, never restores over it. */
export function routerEnvOn(
  cfg: Json,
  r: RouterConfig,
): { cfg: Json; backup: Record<string, string>; backupHelper: string } {
  let backup: Record<string, string> | undefined = r.backup;
  const backupHelper = r.backupHelper ?? ourApiKeyHelperToken(cfg); // captured once, like env
  const next = withEnv(cfg, (env) => {
    if (!backup) {
      backup = {};
      for (const k of ROUTER_ENV) if (typeof env[k] === "string") backup[k] = env[k]!;
    }
    for (const k of ROUTER_ENV) delete env[k];
    env.ANTHROPIC_BASE_URL = routerUrl(r);
    const others = otherHeaders(env[CUSTOM_HEADERS]);
    if (r.claudePassthrough) {
      env[CUSTOM_HEADERS] = [...others, `x-ccfg-token: ${r.token}`].join("\n");
    } else {
      env.ANTHROPIC_AUTH_TOKEN = r.token;
      if (others.length) env[CUSTOM_HEADERS] = others.join("\n");
      else delete env[CUSTOM_HEADERS];
    }
  });
  return { cfg: next, backup: backup ?? {}, backupHelper };
}

export function routerEnvOff(cfg: Json, r: RouterConfig): Json {
  const next = withEnv(cfg, (env) => {
    for (const k of ROUTER_ENV) delete env[k];
    Object.assign(env, r.backup ?? {});
    const others = otherHeaders(env[CUSTOM_HEADERS]); // only the router's own header line goes
    if (others.length) env[CUSTOM_HEADERS] = others.join("\n");
    else delete env[CUSTOM_HEADERS];
  });
  // hand the key back to the helper only where the helper was ccfg's own (or absent): a helper
  // the user typed himself is his choice and must survive taking the router off
  if (r.backupHelper && (next.apiKeyHelper === undefined || isOurApiKeyHelper(next.apiKeyHelper)))
    next.apiKeyHelper = `echo ${r.backupHelper}`;
  // the old window-declaration leftovers go with the restore too - settings.json comes back
  // without anything ccfg stopped owning
  return stripLegacyWindowEnv(next);
}

/** the provider of the model that was chosen last (falls back to the first/default one) */
export const activeOf = (r: RouterConfig, id = readActiveId()) =>
  r.providers.find((p) => p.id === id) ??
  r.providers.find((p) => p.id === r.active) ??
  r.providers[0];
