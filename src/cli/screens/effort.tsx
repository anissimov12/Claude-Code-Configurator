/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/effort.tsx (Router -> Reasoning Effort: /effort mapped onto each model's own values)

 * One row per provider model. Enter opens the model: "Effort Settings" (the five Claude Code levels -
 * Low, Medium, High, xHigh, Max - each with the value this model takes; blank levels are filled in, repeats
 * are fine: low, low, low, high) and "Advanced" (the value for thinking turned off, the thinking-block
 * limit). The levels are stored as a ladder (src/router/convert/effort.ts) and go upstream as
 * reasoning_effort. A model without values gets nothing. Applies to the next request. */

import { useState } from "react";
import { Box, Text } from "ink";
import type { Json } from "../../config";
import {
  byModel,
  CLAUDE_LEVELS,
  composeLadder,
  isEffortValue,
  levelsOf,
  modelNames,
  offValue,
  parseLadder,
  parseParamPath,
  pickRung,
  type ModelThinking,
  type RouterConfig,
  type RouterProvider,
} from "../../router";
import { readPicker } from "../data/picker";
import { Form } from "../ui/form";
import { Hint, Menu, NAV_HINT, type MenuItem } from "../ui/menu";
import { chromeFor, useChrome, useTerminal } from "../ui/terminal";

const NOTE =
  "Claude Code's /effort has five levels: Low, Medium, High, xHigh, Max. Your model has its own words for them (low, medium, high, minimal, ...). " +
  "Open a model and type the value it takes for each level - the same value may repeat, a blank level takes the one below it. " +
  "←/→ here picks a ready list. Off = nothing is sent. Not sure? Your provider's docs list the values; an unknown one may be rejected.";

const LEVEL_NOTE =
  "The value sent to the provider when Claude Code asks for that level. Repeats are fine (low, low, low, high, high); " +
  "a blank level takes the one below it, so one value is enough for all. All blank = nothing is sent.";

const ADV_NOTE =
  "For fine tuning. Thinking-off value: sent when Claude Code turns thinking off (e.g. none). " +
  "Thinking limit: the provider's own parameter name for the thinking-block size (thinking_budget_tokens, reasoning.max_tokens, ...) " +
  "and a fixed size in tokens; blank = Claude Code's own budget. An empty field is not sent.";

const LEVEL_LABEL: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "xHigh", max: "Max" };

/** ready lists for common providers; the person can still type any value per level in Effort Settings */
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

type View = "model" | "levels" | "advanced";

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
  const [edit, setEdit] = useState<{ provider: string; model: string; view: View } | null>(null);

  const toggle = () => {
    const effortRouting = !router.effortRouting;
    if (setRouter({ ...router, effortRouting }))
      notify(true, `Reasoning Effort Router: ${effortRouting ? "on" : "off"} - applies immediately`);
  };

  /** ladder and thinking-block limit of one model; either may be empty (= not sent) */
  const save = (providerId: string, model: string, ladder: string, think: ModelThinking): boolean => {
    const providers = router.providers.map((p) => {
      if (p.id !== providerId) return p;
      const efforts = { ...(p.efforts ?? {}) };
      const thinking = { ...(p.thinking ?? {}) };
      // a row saved under another spelling of the name would shadow this one
      for (const k of Object.keys(efforts)) if (k !== model && k.toLowerCase() === model.toLowerCase()) delete efforts[k];
      for (const k of Object.keys(thinking)) if (k !== model && k.toLowerCase() === model.toLowerCase()) delete thinking[k];
      if (ladder) efforts[model] = ladder;
      else delete efforts[model];
      if (think.param || think.budget) thinking[model] = think;
      else delete thinking[model];
      return {
        ...p,
        efforts: Object.keys(efforts).length ? efforts : undefined,
        thinking: Object.keys(thinking).length ? thinking : undefined,
      };
    });
    return setRouter({ ...router, providers });
  };

  // ←/→ walk the ready lists (a custom one counts as sitting before the first). Only the five levels
  // change: the thinking-off value and the thinking limit stay
  const cycle = (p: RouterProvider, m: string, step: 1 | -1) => {
    const own = byModel(p.efforts, m) ?? "";
    const rungs = parseLadder(own).join(",");
    const cur = PRESETS.findIndex((x) => x.ladder === rungs);
    const next = PRESETS[(((cur < 0 ? (step > 0 ? -1 : 0) : cur) + step) % PRESETS.length + PRESETS.length) % PRESETS.length]!;
    const ladder = composeLadder(levelsOf(next.ladder), offValue(own) ?? "");
    if (save(p.id, m, ladder, byModel(p.thinking, m) ?? {}))
      notify(true, `${m}: ${next.ladder ? next.ladder.split(",").join(" < ") : "off - nothing is sent"}`);
  };

  const hint = `${NAV_HINT} · ←/→ ready list · Enter open the model`;
  const { reserved, showNote, showHint } = chromeFor({ rows, columns, head: useChrome() + 2, hint, note: NOTE });

  if (edit) {
    const p = router.providers.find((x) => x.id === edit.provider);
    if (!p) return null;
    const m = edit.model;
    const th = byModel(p.thinking, m);
    const ladder = byModel(p.efforts, m) ?? "";
    const off = offValue(ladder) ?? "";
    const toModel = () => setEdit({ ...edit, view: "model" });

    if (edit.view === "levels") {
      const cur = levelsOf(ladder);
      return (
        <Form
          key={`${p.id},${m},levels`}
          title={`Effort Settings: ${p.name} · ${m}`}
          topNote="The value sent for each Claude Code level. Applies while the Reasoning Effort Router is on."
          fields={CLAUDE_LEVELS.map((l) => ({ key: l, label: LEVEL_LABEL[l]! }))}
          initial={Object.fromEntries(CLAUDE_LEVELS.map((l, i) => [l, cur[i]!]))}
          actions={[
            {
              label: "✔ Save",
              run: (v) => {
                const typed = CLAUDE_LEVELS.map((l) => (v[l] ?? "").trim());
                const bad = typed.findIndex((t) => t && !isEffortValue(t));
                if (bad >= 0)
                  return `${LEVEL_LABEL[CLAUDE_LEVELS[bad]!]}: one word like low or high (a thinking-off value like none goes to Advanced)`;
                const next = composeLadder(typed, off);
                if (!save(p.id, m, next, th ?? {})) return "Could not write router.json";
                const shown = levelsOf(next);
                notify(true, `${m}: ${shown[0] ? shown.join(" · ") : "no effort"}`);
                toModel();
              },
            },
            { label: "← Back", run: toModel },
          ]}
          onBack={toModel}
          note={LEVEL_NOTE}
        />
      );
    }

    if (edit.view === "advanced")
      return (
        <Form
          key={`${p.id},${m},advanced`}
          title={`Advanced: ${p.name} · ${m}`}
          topNote="For fine tuning. Applies while the Reasoning Effort Router is on. An empty field is not sent."
          fields={[
            { key: "off", label: "Value when thinking is off" },
            { key: "param", label: "Thinking limit parameter" },
            { key: "budget", label: "Thinking limit (tokens, empty = Claude's)" },
          ]}
          initial={{ off, param: th?.param ?? "", budget: th?.budget ?? "" }}
          actions={[
            {
              label: "✔ Save",
              run: (v) => {
                const offV = (v.off ?? "").trim();
                const param = (v.param ?? "").trim();
                const budget = (v.budget ?? "").trim();
                if (offV && !offValue(offV)) return "Thinking-off value: none, off or disabled";
                if (param && !parseParamPath(param))
                  return "Parameter: a body field like thinking_budget_tokens or reasoning.max_tokens (not model/messages/stream/tools/max_tokens)";
                if (budget && (!/^\d+$/.test(budget) || Number(budget) < 1)) return "Limit: a whole number of tokens, 1 or more";
                if (budget && !param) return "Name the parameter that carries the limit first";
                const next = composeLadder(levelsOf(ladder), offV);
                if (!save(p.id, m, next, { param: param || undefined, budget: budget || undefined }))
                  return "Could not write router.json";
                notify(
                  true,
                  `${m}: ${offV ? `thinking off → ${offV}` : "no thinking-off value"}${param ? ` · ${param}=${budget || "Claude's budget"}` : ""}`,
                );
                toModel();
              },
            },
            { label: "← Back", run: toModel },
          ]}
          onBack={toModel}
          note={ADV_NOTE}
        />
      );

    const modelItems: MenuItem[] = [
      {
        label: "Effort Settings",
        value: parseLadder(ladder).length ? <Text>{previewOf(ladder)}</Text> : <Text dimColor>Off - nothing is sent</Text>,
        onSelect: () => setEdit({ ...edit, view: "levels" }),
      },
      {
        label: "Advanced",
        value:
          off || th?.param ? (
            <Text dimColor>
              {off ? `thinking off → ${off}` : ""}
              {off && th?.param ? " · " : ""}
              {th?.param ? `${th.param}=${th.budget ?? "Claude's"}` : ""}
            </Text>
          ) : (
            <Text dimColor>default</Text>
          ),
        onSelect: () => setEdit({ ...edit, view: "advanced" }),
      },
      { label: "← Back", onSelect: () => setEdit(null) },
    ];
    return (
      <Box flexDirection="column">
        <Text bold wrap="truncate-end">
          Reasoning: {p.name} · {m}
        </Text>
        <Box marginTop={1}>
          <Menu items={modelItems} onBack={() => setEdit(null)} cursorKey={`router:effort:${p.id},${m}`} reserved={reserved} />
        </Box>
        {showNote ? <Hint>{NOTE}</Hint> : null}
        {showHint ? <Hint>{NAV_HINT}</Hint> : null}
      </Box>
    );
  }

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
      const ladder = byModel(p.efforts, m) ?? "";
      const th = byModel(p.thinking, m);
      const rungs = parseLadder(ladder).join(",");
      const preset = PRESETS.find((x) => x.ladder === rungs);
      items.push({
        label: `${p.name} · ${m}`,
        value:
          rungs || th?.param ? (
            <Text>
              {rungs ? (preset ? preset.name : "custom") : "no effort"}
              {rungs ? <Text dimColor>  ({previewOf(ladder)})</Text> : null}
              {th?.param ? <Text dimColor>  · {th.param}={th.budget ?? "Claude's"}</Text> : null}
            </Text>
          ) : (
            <Text dimColor>Off - nothing is sent</Text>
          ),
        onSelect: () => setEdit({ provider: p.id, model: m, view: "model" }),
        onLeft: () => cycle(p, m, -1),
        onRight: () => cycle(p, m, 1),
      });
    }
  items.push({ label: "← Back", onSelect: onBack });

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Reasoning Effort
      </Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} cursorKey="router:effort" reserved={reserved} />
      </Box>
      {showNote ? <Hint>{NOTE}</Hint> : null}
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
