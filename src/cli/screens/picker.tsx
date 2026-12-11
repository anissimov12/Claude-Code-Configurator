/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/picker.tsx (the /model list: add/edit/delete, change position, import) */

import { useState } from "react";
import { Box, Text } from "ink";
import {
  fetchContextWindow,
  knownContext,
  readActiveId,
  type ModelSampling,
  type RouterConfig,
  type RouterProvider,
} from "../../router";
import { describeRow, fmtTokens, provLabel, splitModel, strip1m, type PickerEntry } from "../data/picker";
import { ModelFetchScreen, type FetchChoice } from "./modelfetch";
import { Form, type FieldDef, type FormAction } from "../ui/form";
import { Hint, Menu, MOVE_HINT, NAV_HINT, type MenuItem } from "../ui/menu";
import { chromeFor, clampIndex, stickyCursor, textRows, useChrome, useTerminal } from "../ui/terminal";

const PICKER_NOTE = "Order = order in /model (requires Claude Code ≥ 2.1.242). Each model is bound to its provider: the router sends it there. Read only from user/managed settings, not from project/local. Applies on the next claude launch.";
const RESTRICTED = "! The config has availableModels - it may hide rows from this list.";

export function PickerScreen({
  options,
  replace,
  importable,
  restricted,
  router,
  setRouter,
  bind,
  currentName,
  save,
  notify,
  onBack,
}: {
  options: PickerEntry[];
  replace: boolean;
  importable: PickerEntry[];
  restricted: boolean;
  router: RouterConfig;
  setRouter: (next: RouterConfig) => boolean;
  /** the router is on: models are bound to router providers ("id,model") */
  bind: boolean;
  /** name of the direct provider, used while the router is off */
  currentName: string;
  save: (options: PickerEntry[], replace: boolean, msg: string) => void;
  notify: (ok: boolean, text: string) => void;
  onBack: () => void;
}) {
  const [edit, setEdit] = useState<{ index: number | null; mode?: "sampling" } | null>(null);
  // the fetch-models screen (+ Add model opens it first, when there are providers)
  const [fetching, setFetching] = useState(false);
  // what the picked model prefills in the editor (null = a blank row)
  const [pre, setPre] = useState<FetchChoice | null>(null);
  // "Change position": index of the entry being moved (null = browsing the list)
  const [move, setMove] = useState<number | null>(null);
  // where the moving entry would land - the current cursor in move mode
  const [moveAt, setMoveAt] = useState(0);
  // measured before the early return below, and used only by the list branch
  const { rows, columns } = useTerminal();
  const chrome = useChrome();
  const providers = router.providers;
  const bindable = bind && providers.length > 0;
  const activeP =
    providers.find((p) => p.id === readActiveId()) ??
    providers.find((p) => p.id === router.active) ??
    providers[0];

  // + Add model opens the fetch screen first (with the last chosen provider); without
  // providers there is nothing to fetch, so the editor opens as before
  if (fetching && bindable) {
    return (
      <ModelFetchScreen
        providers={providers}
        initialPid={activeP?.id ?? ""}
        has={(pid, id) =>
          options.some((o) => {
            const s = splitModel(o.model, providers); // s.id carries no [1m]
            return s.provider?.id === pid && s.id === id;
          })
        }
        onPick={(c) => {
          setPre(c);
          setFetching(false);
          setEdit({ index: null });
        }}
        onBack={() => setFetching(false)}
      />
    );
  }

  if (edit) {
    const idx = edit.index;
    const cur = idx === null ? undefined : options[idx];
    const close = () => {
      setEdit(null);
      setPre(null); // a prefetched model is prefilled once - a new row starts blank
    };

    // a fetch pick prefills provider, model ID, label and the probed context window
    const preProv = pre ? providers.find((p) => p.id === pre.pid) : undefined;
    const sp = cur
      ? splitModel(cur.model, bindable ? providers : [])
      : pre && preProv
        ? { id: pre.modelId, provider: bindable ? preProv : undefined }
        : { id: "", provider: undefined };
    const defProv = bindable ? (sp.provider ?? activeP) : undefined;
    const provNames = bindable ? providers.map((p) => provLabel(p, providers)) : [currentName];

    const pick = (v: Record<string, string>) =>
      bindable ? providers.find((p) => provLabel(p, providers) === v.provider) : undefined;
    const bare = (v: Record<string, string>, prov: RouterProvider) => {
      const id = (v.model ?? "").trim();
      return strip1m(id.startsWith(`${prov.id},`) ? id.slice(prov.id.length + 1) : id);
    };

    // "Model Settings": manual sampling knobs the router sends upstream for this model
    if (edit?.mode === "sampling" && cur && bindable) {
      const sp = splitModel(cur.model, providers);
      const prov = sp.provider;
      if (!prov) return null;
      const saved = prov.sampling?.[sp.id] ?? {};
      const numOk = (s: string) => /^\d*\.?\d*$/.test(s) && (s === "" || Number.isFinite(Number(s)));

      const samplingActions: FormAction[] = [
        {
          label: "✔ Save",
          run: (v) => {
            const t = (k: string) => (v[k] ?? "").trim();
            if (!numOk(t("temperature"))) return "Temperature: a number (empty = not set)";
            if (!numOk(t("top_p"))) return "Top P: a number (empty = not set)";
            if (!numOk(t("top_k"))) return "Top K: a number (empty = not set)";
            const tVal = t("temperature"), pVal = t("top_p"), kVal = t("top_k");
            if (tVal !== "" && (Number(tVal) < 0 || Number(tVal) > 2)) return "Temperature: 0 to 2";
            if (pVal !== "" && (Number(pVal) < 0 || Number(pVal) > 1)) return "Top P: 0 to 1";

            const sampling = { ...(prov.sampling ?? {}) };
            const row: ModelSampling = {};
            if (tVal) row.temperature = String(Number(tVal));
            if (pVal) row.topP = String(Number(pVal));
            if (kVal) row.topK = String(Number(kVal));
            if (Object.keys(row).length) sampling[sp.id] = row;
            else delete sampling[sp.id];

            const ok = setRouter({
              ...router,
              providers: providers.map((p) =>
                p.id === prov.id ? { ...p, sampling: Object.keys(sampling).length ? sampling : undefined } : p,
              ),
            });
            if (!ok) return "Could not write router.json";
            notify(true, `Model settings saved for ${prov.name} · ${sp.id}`);
            setEdit({ index: idx }); // back to the row editor
          },
        },
        { label: "← Back", run: () => setEdit({ index: idx }) },
      ];

      return (
        <Form
          key={`sampling-${idx}`}
          title={`Model Settings: ${cur.label || sp.id}`}
          topNote="Not every provider supports these options - some ignore them, some reject the request. The router forwards them as-is (they win over what Claude Code sends)."
          fields={[
            { key: "temperature", label: "Temperature (0 to 2)" },
            { key: "top_p", label: "Top P (0 to 1)" },
            { key: "top_k", label: "Top K" },
          ]}
          initial={{
            temperature: saved.temperature ?? "",
            top_p: saved.topP ?? "",
            top_k: saved.topK ?? "",
          }}
          actions={samplingActions}
          onBack={() => setEdit({ index: idx })}
        />
      );
    }

    const actions: FormAction[] = [
      {
        label: "✔ Save",
        run: (v) => {
          const id = (v.model ?? "").trim();
          if (!id) return "Specify model (a model ID or an alias)";
          const prov = pick(v);
          if (bindable && !prov) return "Pick a provider";
          const ctxStr = (v.context ?? "").trim();
          if (!/^\d*$/.test(ctxStr)) return "Context window: digits only";

          // the contexts edit first: the row's text must show what is being saved now, not
          // what this model was known for before (a stale probe / the previous value)
          const saved = prov
            ? providers.map((p) => {
                if (p.id !== prov.id) return p;
                const contexts = { ...p.contexts };
                if (ctxStr) contexts[bare(v, prov)] = ctxStr;
                else delete contexts[bare(v, prov)];
                return { ...p, contexts };
              })
            : providers;

          const entry: PickerEntry = {
            model: prov ? `${prov.id},${bare(v, prov)}${router.suffix1m ? "[1m]" : ""}` : id,
          };
          if (v.label?.trim()) entry.label = v.label.trim();
          entry.description = describeRow(entry.model, saved, currentName);

          if (prov) {
            const ok = setRouter({ ...router, providers: saved });
            if (!ok) return "Could not write router.json";
          }

          const next = [...options];
          if (idx === null) next.push(entry);
          else next[idx] = entry;
          save(next, replace, idx === null ? "Model added to /model" : "Row updated");
          close();
        },
      },
      ...(bindable
        ? [
            {
              label: "⟳ Get Context",
              run: async (v: Record<string, string>, set: (k: string, val: string) => void) => {
                const prov = pick(v);
                const id = prov ? bare(v, prov) : "";
                if (!prov || !id) return "Specify the model and the provider first";
                const n = await fetchContextWindow(prov, id);
                if (!n) return "The provider does not report it: enter the number by hand";
                set("context", String(n));
              },
            } satisfies FormAction,
          ]
        : []),
      ...(bindable && idx !== null
        ? [
            {
              // manual Temperature / Top P / Top K for this model (router.json)
              label: "⚗ Model Settings",
              run: () => setEdit({ index: idx, mode: "sampling" }),
            },
          ]
        : []),
      ...(idx !== null
        ? [
            {
              // drop into the list: the row follows the cursor, Enter puts it there
              label: "⇄ Change position",
              run: () => {
                stickyCursor.set("picker", idx);
                setMoveAt(idx);
                setMove(idx);
                close();
              },
            },
            {
              label: "✖ Delete",
              run: () => {
                const next = options.filter((_, i) => i !== idx);
                save(next, replace && next.length > 0, "Row deleted");
                close();
              },
            },
          ]
        : []),
      { label: "← Back", run: close },
    ];

    const fields: FieldDef[] = [
      { key: "model", label: "Model ID / alias" },
      { key: "label", label: "Name in the list (label)" },
      ...(bindable ? [{ key: "context", label: "Context window (tokens, empty = auto)" }] : []),
      { key: "provider", label: "Provider", options: provNames },
    ];

    return (
      <Form
        key={idx ?? "new"}
        title={idx === null ? "New model in /model" : "Row in /model"}
        fields={fields}
        initial={{
          model: sp.id,
          label: cur?.label ?? (pre?.label || ""),
          provider: bindable ? (defProv ? provLabel(defProv, providers) : "") : currentName,
          context: defProv?.contexts[sp.id] ?? (pre?.context ? String(pre.context) : ""),
        }}
        onBack={close}
        actions={actions}
        note="Provider is where the router sends this model (shown as its description in /model). Context window empty = the router asks the provider; the number is what Claude Code's meter and auto-compact are scaled to."
      />
    );
  }

  const toggleReplace = () => {
    if (options.length === 0) return notify(false, "Add at least one model first");
    // the flag itself shows the new state - no notification needed
    save(options, !replace, "");
  };

  // "Change position": the entry is lifted out of the list and re-inserted at the
  // cursor; only the models are listed here, so the cursor index IS the model index
  const at = clampIndex(moveAt, options.length);
  const shown =
    move !== null && options.length > 0
      ? [
          ...options.filter((_, i) => i !== move).slice(0, at),
          options[move]!,
          ...options.filter((_, i) => i !== move).slice(at),
        ]
      : null;

  /** saves the order with the entry at `to` (the cursor row) */
  const commit = (to: number) => {
    if (move === null) return;
    const p = clampIndex(to, options.length);
    const rest = options.filter((_, i) => i !== move);
    save([...rest.slice(0, p), options[move]!, ...rest.slice(p)], replace, "Position changed");
    stickyCursor.set("picker", p + 1); // the normal list has the toggle row on top
    setMove(null);
  };
  const cancelMove = () => {
    if (move !== null) stickyCursor.set("picker", move + 1);
    setMove(null);
  };

  const rowValue = (o: PickerEntry) => {
    const s = splitModel(o.model, providers);
    const name = s.provider?.name ?? o.description ?? "";
    const ctx = s.provider ? knownContext(s.provider, s.id) : 0;
    return [name, ctx > 0 ? fmtTokens(ctx) : ""].filter(Boolean).join(" · ") || undefined;
  };

  const items: MenuItem[] = shown
    ? shown.map((o, i): MenuItem => ({
        label: `${i === at ? "" : " "} ${i + 1}. ${o.label || o.model}`,
        value: rowValue(o),
        onSelect: () => commit(i),
      }))
    : [
        {
          label: "Hide built-in list",
          flag: replace,
          onSelect: toggleReplace,
          onLeft: toggleReplace,
          onRight: toggleReplace,
        },
        ...options.map((o, i): MenuItem => ({
          label: `${i + 1}. ${o.label || o.model}`,
          value: rowValue(o),
          onSelect: () => setEdit({ index: i }),
        })),
        { label: "+ Add model", onSelect: () => (bindable ? setFetching(true) : setEdit({ index: null })) },
        ...(importable.length
          ? [
              {
                label: "⇩ Import from provider aliases",
                value: `+${importable.length}`,
                onSelect: () =>
                  save([...options, ...importable], replace, `Models added: ${importable.length}`),
              } satisfies MenuItem,
            ]
          : []),
        { label: "← Back", onSelect: onBack },
      ];

  const hint = shown ? MOVE_HINT : NAV_HINT;
  const { reserved, showNote, showHint } = chromeFor({
    rows,
    columns,
    // app frame, title, and the warning line, which wraps on a narrow terminal
    head: chrome + 2 + (restricted ? textRows(RESTRICTED, columns) : 0),
    hint,
    note: PICKER_NOTE,
  });

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        {shown ? "Model list in /model — choose position" : "Model list in /model"}
      </Text>
      <Box marginTop={1}>
        <Menu
          key={shown ? "move" : "list"} // remount so the cursor starts where the entry is
          items={items}
          onBack={shown ? cancelMove : onBack}
          cursorKey="picker"
          reserved={reserved}
          onCursor={shown ? setMoveAt : undefined}
        />
      </Box>
      {restricted && <Text dimColor>{RESTRICTED}</Text>}
      {showNote ? <Hint>{PICKER_NOTE}</Hint> : null}
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
