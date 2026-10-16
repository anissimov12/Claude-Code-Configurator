/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/router.ts (what the router takes over in settings.json while it is on) */

import { withEnv, type Json } from "../../config";
import { readActiveId, routerUrl, type RouterConfig } from "../../router";
import { PROVIDER_ENV } from "./providers";

// everything the router takes over in settings.json while it is on
export const ROUTER_ENV = [...PROVIDER_ENV, "ANTHROPIC_API_KEY"];

export function routerEnvOn(cfg: Json, r: RouterConfig): { cfg: Json; backup: Record<string, string> } {
  let backup: Record<string, string> | undefined = r.backup;
  const next = withEnv(cfg, (env) => {
    if (!backup) {
      backup = {};
      for (const k of ROUTER_ENV) if (typeof env[k] === "string") backup[k] = env[k]!;
    }
    for (const k of ROUTER_ENV) delete env[k];
    env.ANTHROPIC_BASE_URL = routerUrl(r);
    env.ANTHROPIC_AUTH_TOKEN = r.token;
  });
  return { cfg: next, backup: backup ?? {} };
}

export function routerEnvOff(cfg: Json, r: RouterConfig): Json {
  return withEnv(cfg, (env) => {
    for (const k of ROUTER_ENV) delete env[k];
    Object.assign(env, r.backup ?? {});
  });
}

/** the provider of the model that was chosen last (falls back to the first/default one) */
export const activeOf = (r: RouterConfig, id = readActiveId()) =>
  r.providers.find((p) => p.id === id) ??
  r.providers.find((p) => p.id === r.active) ??
  r.providers[0];
