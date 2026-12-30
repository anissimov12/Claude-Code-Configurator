/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { readFileSync, writeFileSync } from "node:fs";
import { ACTIVE_FILE, ensureDirOf } from "../system/paths";
import { ALIAS_KEYS, type RouterConfig, type RouterProvider } from "../system/types";
import { isDesktopId } from "./desktop";

/* MARK: active provider (follows the model that was chosen)
*/

let lastProvider = "";

export function setLastProvider(id: string) {
  if (id === lastProvider) return;
  lastProvider = id;
  try {
    ensureDirOf(ACTIVE_FILE);
    writeFileSync(ACTIVE_FILE, id);
  } catch {}
}

/** id of the provider the most recently chosen model belongs to ("" = nothing chosen yet) */
export function readActiveId(): string {
  try {
    return readFileSync(ACTIVE_FILE, "utf8").trim();
  } catch {
    return "";
  }
}

/** `router.active` value while the last chosen model is a real Claude one (passthrough mode) */
export const ANTHROPIC_ACTIVE = "@anthropic";

/**
 * Mixed mode: does this request go to Anthropic as it is? Only a bare Claude name qualifies - a
 * `provider,model` binding or a Desktop fake ID never does - and only while claudePassthrough is on.
 * The background `haiku` calls (titles, summaries) are not a choice of their own: they follow the
 * model chosen last, so they pass through only when that was a Claude one (or nothing was chosen yet) -
 * unless the request is the main thread's (`mainThread`: it carries tools, which a title/summary call
 * never does): a person who picked Haiku in /model gets Haiku, not the provider's haiku slot.
 */
export function isPassthrough(cfg: RouterConfig, incoming: string, last = lastProvider, mainThread = false): boolean {
  if (!cfg.claudePassthrough) return false;
  const raw = incoming.trim().replace(/\[1m\]$/i, "");
  if (!raw || raw.includes(",")) return false;
  const lower = raw.toLowerCase();
  if (!(lower.startsWith("claude") || ALIAS_KEYS.some((k) => lower === k))) return false;
  // Unknown Desktop fake IDs must reach desktopTarget(), which reports a useful local error.
  // Otherwise mixed mode would forward them to Anthropic as if they were real Claude models.
  if (isDesktopId(lower)) return false;
  // a Claude Desktop fake claude-<hash> ID stands for a provider model
  if (cfg.desktop.aliases.some((a) => [a.id, ...(a.ids ?? [])].some((x) => x.toLowerCase() === lower))) return false;
  if (lower.includes("haiku")) return mainThread || last === "" || last === ANTHROPIC_ACTIVE;
  return true;
}

export const modelNames = (p: RouterProvider) =>
  [p.models.model, ...ALIAS_KEYS.map((k) => p.models[k])].filter(Boolean);

export function resolveModel(
  cfg: RouterConfig,
  incoming: string,
  prefer = "",
): { provider: RouterProvider; model: string; explicit: boolean } | null {
  const raw = incoming.trim().replace(/\[1m\]$/i, "");
  const firstModel = (p: RouterProvider) => modelNames(p)[0] ?? "";

  // explicit: "provider-id,model" - the model is bound to its provider
  const comma = raw.indexOf(",");
  if (comma > 0) {
    const pid = raw.slice(0, comma).trim().toLowerCase();
    const p = cfg.providers.find((x) => x.id.toLowerCase() === pid || x.name.toLowerCase() === pid);
    if (p)
      return { provider: p, model: raw.slice(comma + 1).trim() || firstModel(p), explicit: true };
  }

  // no explicit binding: the provider of the last chosen model, else the configured fallback
  const fallback =
    cfg.providers.find((x) => x.id === prefer) ??
    cfg.providers.find((x) => x.id === cfg.active) ??
    cfg.providers[0];
  if (!fallback) return null;

  const lower = raw.toLowerCase();
  const isClaude = lower.startsWith("claude") || ALIAS_KEYS.some((k) => lower === k);
  // a non-Claude name is a deliberate choice of the user - pass it through,
  // to the provider that has this very model configured
  if (!isClaude && raw) {
    const owners = cfg.providers.filter((x) => modelNames(x).includes(raw));
    const p = owners.find((x) => x.id === fallback.id) ?? owners[0] ?? fallback;
    return { provider: p, model: raw, explicit: owners.length > 0 };
  }

  // Claude names (background haiku calls etc.) follow the provider of the current model
  const fam = ALIAS_KEYS.find((k) => lower.includes(k));
  return {
    provider: fallback,
    model: (fam && fallback.models[fam]) || firstModel(fallback) || raw,
    explicit: false,
  };
}

export const getLastProvider = () => lastProvider;
export function loadLastProvider() {
  lastProvider = readActiveId();
}
