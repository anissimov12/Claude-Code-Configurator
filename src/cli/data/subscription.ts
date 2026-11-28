/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/subscription.ts (is Claude Code signed in with an Anthropic subscription?)

 * Claude Code keeps the login in ~/.claude/.credentials.json (Windows/Linux; the macOS keychain holds
 * it elsewhere, so there it reads as "no subscription" and the features that need one stay hidden). */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { routerUrl, type RouterConfig } from "../../router";

/** a Pro/Max/Team/Enterprise login exists: the credentials file names a subscriptionType */
export function claudeLogin(): boolean {
  const file = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), ".credentials.json");
  if (!existsSync(file)) return false;
  try {
    const t = (JSON.parse(readFileSync(file, "utf8")) as { claudeAiOauth?: { subscriptionType?: unknown } })
      .claudeAiOauth?.subscriptionType;
    return typeof t === "string" && t.length > 0;
  } catch {
    return false;
  }
}

/**
 * Do Claude Code's requests actually ride the subscription right now? Only then does the API report
 * rate-limit windows, so only then is the statusline's usage part offered. A router session talks to
 * another provider - except in mixed mode (claudePassthrough), where the router passes the login
 * through and the base URL in settings.json is the router's own; an API key or a foreign endpoint in
 * settings.json means no subscription either.
 */
export function hasSubscription(
  env: Record<string, string | undefined>,
  router: Pick<RouterConfig, "enabled" | "claudePassthrough" | "port">,
): boolean {
  const mixed = router.enabled && router.claudePassthrough;
  if (router.enabled && !mixed) return false;
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) return false;
  if (env.ANTHROPIC_BASE_URL && !(mixed && env.ANTHROPIC_BASE_URL === routerUrl(router))) return false;
  return claudeLogin();
}
