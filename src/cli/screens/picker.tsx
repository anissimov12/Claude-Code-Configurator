/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/picker.tsx (the /model list: add/edit/delete, change position, import) */

import { useState } from "react";
import { Box, Text } from "ink";
import { fetchContextWindow, readActiveId, type RouterConfig, type RouterProvider } from "../../router";
import { fmtTokens, provLabel, splitModel, strip1m, type PickerEntry } from "../data/picker";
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
  const [edit, setEdit] = useState<{ index: number | null } | null>(null);
  // "Change position": index of the entry being moved (null = browsing the list)
  const [move, setMove] = useState<number | null>(null);
  // where the moving entry would land - the current cursor in move mode
  const [moveAt, setMoveAt] = useState(0);
  // measured before the early return below, and used only by the list branch
  const { rows, columns } = useTerminal();
  const chrome = useChrome();
  const providers = router.providers;
  const bindable = bind && providers.length > 0;

  if (edit) {
    const idx = edit.index;
    const cur = idx === null ? undefined : options[idx];
    const close = () => setEdit(null);

    const sp = cur ? splitModel(cur.model, bindable ? providers : []) : { id: "", provider: undefined };
    const activeP =
      providers.find((p) => p.id === readActiveId()) ??
      providers.find((p) => p.id === router.active) ??
      providers[0];
    const defProv = bindable ? (sp.provider ?? activeP) : undefined;
    const provNames = bindable ? providers.map((p) => provLabel(p, providers)) : [currentName];

    const pick = (v: Record<string, string>) =>
      bindable ? providers.find((p) => provLabel(p, providers) === v.provider) : undefined;
    const bare = (v: Record<string, string>, prov: RouterProvider) => {
      const id = (v.model ?? "").trim();
      return strip1m(id.startsWith(`${prov.id},`) ? id.slice(prov.id.length + 1) : id);
    };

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

          const entry: PickerEntry = {
            model: prov ? `${prov.id},${bare(v, prov)}${router.suffix1m ? "[1m]" : ""}` : id,
          };
          if (v.label?.trim()) entry.label = v.label.trim();
          const ctxVal = prov ? Number(prov.contexts[bare(v, prov)]) : 0;
          entry.description = prov ? `${prov.name}${ctxVal > 0 ? ` · ${fmtTokens(ctxVal)}` : ""}` : currentName;

          if (prov) {
            const contexts = { ...prov.contexts };
            if (ctxStr) contexts[bare(v, prov)] = ctxStr;
            else delete contexts[bare(v, prov)];
            const ok = setRouter({
              ...router,
              providers: providers.map((p) => (p.id === prov.id ? { ...p, contexts } : p)),
            });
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
              label: "⟳ Ask provider for context window",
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
      { key: "provider", label: "Provider", options: provNames },
      ...(bindable ? [{ key: "context", label: "Context window (tokens, empty = auto)" }] : []),
    ];

    return (
      <Form
        key={idx ?? "new"}
        title={idx === null ? "New model in /model" : "Row in /model"}
        fields={fields}
        initial={{
          model: sp.id,
          label: cur?.label ?? "",
          provider: bindable ? (defProv ? provLabel(defProv, providers) : "") : currentName,
          context: defProv?.contexts[sp.id] ?? "",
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
    const ctx = s.provider ? Number(s.provider.contexts[s.id]) : 0;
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
        { label: "+ Add model", onSelect: () => setEdit({ index: null }) },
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
