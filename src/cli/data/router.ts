/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/router.ts (what the router takes over in settings.json while it is on) */

import { isOurApiKeyHelper, ourApiKeyHelperToken, withEnv, type Json } from "../../config";
import { readActiveId, routerUrl, type RouterConfig } from "../../router";
import { PROVIDER_ENV } from "./providers";

// everything the router takes over in settings.json while it is on
export const ROUTER_ENV = [...PROVIDER_ENV, "ANTHROPIC_API_KEY"];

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
    env.ANTHROPIC_AUTH_TOKEN = r.token;
  });
  return { cfg: next, backup: backup ?? {}, backupHelper };
}

export function routerEnvOff(cfg: Json, r: RouterConfig): Json {
  const next = withEnv(cfg, (env) => {
    for (const k of ROUTER_ENV) delete env[k];
    Object.assign(env, r.backup ?? {});
  });
  // hand the key back to the helper only where the helper was ccfg's own (or absent): a helper
  // the user typed himself is his choice and must survive taking the router off
  if (r.backupHelper && (next.apiKeyHelper === undefined || isOurApiKeyHelper(next.apiKeyHelper)))
    next.apiKeyHelper = `echo ${r.backupHelper}`;
  return next;
}

/** the provider of the model that was chosen last (falls back to the first/default one) */
export const activeOf = (r: RouterConfig, id = readActiveId()) =>
  r.providers.find((p) => p.id === id) ??
  r.providers.find((p) => p.id === r.active) ??
  r.providers[0];
