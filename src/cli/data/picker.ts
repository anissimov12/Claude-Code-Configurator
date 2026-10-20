/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/picker.ts (the /model list: modelPicker options in settings.json) */

import type { Json } from "../../config";
import { knownContext, type RouterConfig, type RouterProvider } from "../../router";

// modelPicker: { options: [{ model, label?, description? }], replaceBuiltInOptions? }
export interface PickerEntry {
  model: string;
  label?: string;
  description?: string;
}

export function readPicker(cfg: Json): { options: PickerEntry[]; replace: boolean } {
  const mp = cfg.modelPicker ?? {};
  const options: PickerEntry[] = Array.isArray(mp.options)
    ? mp.options.filter((o: any) => o && typeof o.model === "string")
    : [];
  return { options, replace: mp.replaceBuiltInOptions === true };
}

export function writePicker(cfg: Json, options: PickerEntry[], replace: boolean): Json {
  const next: Json = structuredClone(cfg);
  if (options.length === 0) delete next.modelPicker;
  else next.modelPicker = { ...(next.modelPicker ?? {}), options, replaceBuiltInOptions: replace };
  return next;
}

export const strip1m = (m: string) => m.replace(/\[1m\]$/i, "");

export function splitModel(
  model: string,
  providers: RouterProvider[],
): { provider?: RouterProvider; id: string } {
  const i = model.indexOf(",");
  if (i > 0) {
    const p = providers.find((x) => x.id === model.slice(0, i));
    if (p) return { provider: p, id: strip1m(model.slice(i + 1)) }; // contexts are keyed without [1m]
  }
  return { id: model };
}

export const provLabel = (p: RouterProvider, all: RouterProvider[]) =>
  all.filter((x) => x.name === p.name).length > 1 ? `${p.name} (${p.id})` : p.name;

export const describeRow = (model: string, providers: RouterProvider[], fallback: string) => {
  const s = splitModel(model, providers);
  if (!s.provider) return fallback;
  const ctx = knownContext(s.provider, s.id);
  return `${s.provider.name}${ctx > 0 ? ` · ${fmtTokens(ctx)}` : ""}`;
};

export function syncDescriptions(
  cfg: Json,
  providers: RouterProvider[],
  fallback: string,
): Json | null {
  const { options, replace } = readPicker(cfg);
  if (!options.length) return null;
  let changed = false;
  const next = options.map((o) => {
    if (!splitModel(o.model, providers).provider) return o;
    const d = describeRow(o.model, providers, fallback);
    if (o.description === d) return o;
    changed = true;
    return { ...o, description: d };
  });
  return changed ? writePicker(cfg, next, replace) : null;
}

export const fmtTokens = (n: number) =>
  n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
