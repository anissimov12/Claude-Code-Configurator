/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/router/network/desktop.ts (the Claude Desktop Router: fake claude-... model IDs) */

import { createHash } from "node:crypto";
import type { DesktopAlias, RouterConfig, RouterProvider } from "../system/types";

/** the prefix Claude Code Desktop insists on */
export const DESKTOP_PREFIX = "claude-";
/** length of the hash part of a fake model ID */
export const DESKTOP_HASH_LEN = 12;

/** the hash of a provider/model pair */
export const desktopHash = (provider: string, model: string) =>
  createHash("sha256")
    .update(`${provider}:${model}`)
    .digest("hex")
    .slice(0, DESKTOP_HASH_LEN);

/** the fake model ID the user types into Claude Code Desktop */
export const makeDesktopId = (provider: string, model: string) =>
  DESKTOP_PREFIX + desktopHash(provider, model);

/** a fake ID of the shape the router hands out */
export const isDesktopId = (model: string) =>
  new RegExp(`^${DESKTOP_PREFIX}[0-9a-f]{${DESKTOP_HASH_LEN}}$`, "i").test(model.trim());

/** an ID as it arrives in a request (the [1m] suffix does not belong to the alias) */
export const desktopKey = (model: string) => model.trim().replace(/\[1m\]$/i, "").toLowerCase();

export type DesktopTarget =
  | { ok: true; provider: RouterProvider; model: string; alias: DesktopAlias }
  | { ok: false; id: string; reason: "disabled" | "no-provider" | "no-model" | "unknown" };

/**
 * The alias a request asks for. It is found even when the mode is off - a stale fake ID must
 * not silently fall through to the default model of the default provider, the user gets a clear
 * error instead. An ID of the right shape that the router does not know is an error too, for
 * the same reason.
 */
export function desktopTarget(cfg: RouterConfig, incoming: string): DesktopTarget | null {
  const want = desktopKey(incoming);
  if (!want) return null;
  const d = cfg.desktop;
  const alias = d?.aliases.find((a) => desktopKey(a.id) === want);
  if (!alias) {
    // only an ID of the shape the router hands out is an error - a real Claude name is not
    if (d?.enabled && isDesktopId(want)) return { ok: false, id: want, reason: "unknown" };
    return null;
  }
  if (!d?.enabled) return { ok: false, id: alias.id, reason: "disabled" };
  if (!alias.model.trim()) return { ok: false, id: alias.id, reason: "no-model" };
  const provider = cfg.providers.find((p) => p.id === alias.provider);
  if (!provider) return { ok: false, id: alias.id, reason: "no-provider" };
  return { ok: true, provider, model: alias.model.trim(), alias };
}

/** the error the router answers with when a fake ID cannot be used */
export const desktopError = (t: Extract<DesktopTarget, { ok: false }>) =>
  t.reason === "disabled"
    ? `Claude Desktop Router is off - turn it on in Router -> Claude Desktop Router`
    : t.reason === "unknown"
      ? `Claude Desktop Router: "${t.id}" is not a known model - add it in Router -> Claude Desktop Router`
      : t.reason === "no-provider"
        ? `Claude Desktop Router: the provider of "${t.id}" is gone - fix or delete the model`
        : `Claude Desktop Router: "${t.id}" has no model`;
