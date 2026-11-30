/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/effort.tsx (Router -> Reasoning Effort: /effort mapped onto each model's own ladder)

 * One row per provider model: the ladder that model accepts, lowest first ("minimal,low,medium,high").
 * Claude Code's low/medium/high/xhigh/max land on it by rank (src/router/convert/effort.ts) and go
 * upstream as reasoning_effort. A model without a ladder gets nothing. Applies to the next request. */

import { useState } from "react";
import { Box, Text, useInput } from "ink";
import TextInput from "ink-text-input";
import type { Json } from "../../config";
import { CLAUDE_LEVELS, modelNames, parseLadder, pickRung, type RouterConfig, type RouterProvider } from "../../router";
import { readPicker } from "../data/picker";
import { EDIT_HINT, Hint, Menu, NAV_HINT, type MenuItem } from "../ui/menu";
import { chromeFor, useChrome, useTerminal } from "../ui/terminal";

const NOTE =
  "What the model accepts for reasoning_effort, lowest first. Claude Code's /effort (low, medium, high, xhigh, max) then lands on it by rank: " +
  "low = lowest, max = highest, the levels between step up one rung each (a short list runs out at its top). " +
  "←/→ pick a ready list, Enter types your own. Off = nothing is sent. Not sure? Your provider's docs list the values; an unknown one may be rejected.";

/** ready lists for common providers; the person can still type any list with Enter */
const PRESETS: { name: string; ladder: string }[] = [
  { name: "Off", ladder: "" },
  { name: "low, medium, high", ladder: "low,medium,high" },
  { name: "minimal, low, medium, high", ladder: "minimal,low,medium,high" },
  { name: "low, medium, xhigh", ladder: "low,medium,xhigh" },
  { name: "low, medium, high, xhigh, max", ladder: "low,medium,high,xhigh,max" },
];

/** what each Claude Code level will send for a ladder: `low→low · med→medium · high→xhigh ...` */
const SHORT: Record<string, string> = { low: "low", medium: "med", high: "high", xhigh: "xhigh", max: "max" };
const previewOf = (ladder: string): string =>
  CLAUDE_LEVELS.map((l) => `${SHORT[l]}→${pickRung(l, parseLadder(ladder)) ?? "-"}`).join(" · ");

/** the models of a provider: the /model rows bound to it (`provider,model[1m]`) and its alias slots -
 *  the same list the person sees in /model, nothing left over from old context or ladder rows */
function modelsOf(p: RouterProvider, cfg: Json): string[] {
  const out = new Set<string>(modelNames(p));
  for (const o of readPicker(cfg).options) {
    const comma = o.model.indexOf(",");
    if (comma > 0 && o.model.slice(0, comma).trim().toLowerCase() === p.id.toLowerCase())
      out.add(o.model.slice(comma + 1).trim().replace(/\[1m\]$/i, ""));
  }
  out.delete("");
  return [...out];
}

export function EffortScreen({
  router,
  cfg,
  setRouter,
  notify,
  onBack,
}: {
  router: RouterConfig;
  cfg: Json;
  setRouter: (next: RouterConfig) => boolean;
  notify: (ok: boolean, text: string) => void;
  onBack: () => void;
}) {
  const { rows, columns } = useTerminal();
  const [edit, setEdit] = useState<{ provider: string; model: string; draft: string } | null>(null);
  useInput((_, key) => key.escape && setEdit(null), { isActive: edit !== null });

  const toggle = () => {
    const effortRouting = !router.effortRouting;
    if (setRouter({ ...router, effortRouting }))
      notify(true, `Reasoning Effort Router: ${effortRouting ? "on" : "off"} - applies immediately`);
  };

  const save = (providerId: string, model: string, draft: string) => {
    const ladder = parseLadder(draft).join(",");
    const same = (p: RouterProvider) => (p.efforts?.[model] ?? "") === ladder;
    if (router.providers.some((p) => p.id === providerId && same(p))) return setEdit(null);
    const providers = router.providers.map((p) => {
      if (p.id !== providerId) return p;
      const efforts = { ...(p.efforts ?? {}) };
      if (ladder) efforts[model] = ladder;
      else delete efforts[model];
      return { ...p, efforts: Object.keys(efforts).length ? efforts : undefined };
    });
    setEdit(null);
    if (setRouter({ ...router, providers })) notify(true, `${model}: ${ladder ? `${ladder.split(",").join(" < ")}` : "off - nothing is sent"}`);
  };

  // ←/→ walk the ready lists (a custom one counts as sitting before the first)
  const cycle = (p: RouterProvider, m: string, step: 1 | -1) => {
    const cur = PRESETS.findIndex((x) => x.ladder === (p.efforts?.[m] ?? ""));
    const next = PRESETS[(((cur < 0 ? (step > 0 ? -1 : 0) : cur) + step) % PRESETS.length + PRESETS.length) % PRESETS.length]!;
    save(p.id, m, next.ladder);
  };

  const items: MenuItem[] = [
    {
      label: "Reasoning Effort Router",
      flag: router.effortRouting,
      onSelect: toggle,
      onLeft: toggle,
      onRight: toggle,
    },
  ];
  for (const p of router.providers)
    for (const m of modelsOf(p, cfg)) {
      const editing = edit?.provider === p.id && edit.model === m;
      const ladder = p.efforts?.[m] ?? "";
      const preset = PRESETS.find((x) => x.ladder === ladder);
      items.push({
        label: `${p.name} · ${m}`,
        value: editing ? (
          <TextInput
            value={edit.draft}
            placeholder="low,medium,high"
            onChange={(draft) => setEdit({ ...edit, draft })}
            onSubmit={() => save(p.id, m, edit.draft)}
          />
        ) : ladder ? (
          <Text>
            {preset ? preset.name : `custom: ${ladder.split(",").join(" < ")}`}
            <Text dimColor>  ({previewOf(ladder)})</Text>
          </Text>
        ) : (
          <Text dimColor>Off - nothing is sent</Text>
        ),
        onSelect: () => setEdit({ provider: p.id, model: m, draft: ladder }),
        onLeft: () => cycle(p, m, -1),
        onRight: () => cycle(p, m, 1),
      });
    }
  items.push({ label: "← Back", onSelect: onBack });

  const hint = edit ? `Lowest first, comma-separated · ${EDIT_HINT}` : `${NAV_HINT} · ←/→ ready list · Enter type your own`;
  const { reserved, showNote, showHint } = chromeFor({ rows, columns, head: useChrome() + 2, hint, note: NOTE });
  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Reasoning Effort
      </Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} isActive={edit === null} cursorKey="router:effort" reserved={reserved} />
      </Box>
      {showNote ? <Hint>{NOTE}</Hint> : null}
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
