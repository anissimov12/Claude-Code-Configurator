/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/ui/form.tsx (the generic field + actions form) */

import { useRef, useState } from "react";
import { Box, Text, useInput } from "ink";
import TextInput from "ink-text-input";
import { EDIT_HINT, Hint, Menu, NAV_HINT, type MenuItem } from "./menu";
import { chromeFor, textRows, useChrome, useTerminal } from "./terminal";
import { maskSecret } from "./util";

export interface FieldDef {
  key: string;
  label: string;
  secret?: boolean;
  options?: string[];
}
export interface FormAction {
  label: string;
  run: (
    v: Record<string, string>,
    set: (key: string, value: string) => void,
  ) => string | void | Promise<string | void>;
}

export function Form({
  title,
  fields,
  initial,
  actions,
  onBack,
  note,
  topNote,
  menuKey,
}: {
  title: string;
  fields: FieldDef[];
  initial: Record<string, string>;
  actions: FormAction[];
  onBack: () => void;
  note?: string;
  /** a dim remark right under the title (reserved into the chrome) */
  topNote?: string;
  menuKey?: string;
}) {
  const [v, setV] = useState<Record<string, string>>(initial);
  const [editing, setEditing] = useState<string | null>(null);
  const [backup, setBackup] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const base = useRef(initial);
  const { rows, columns } = useTerminal();
  const hint = editing ? EDIT_HINT : NAV_HINT;
  const dirty = Object.keys({ ...base.current, ...v }).some((k) => (base.current[k] ?? "") !== (v[k] ?? ""));
  /* the first "✔ ..." action is the form's save: leaving with unsaved edits asks about it */
  const saveAction = actions.find((a) => a.label.startsWith("✔"));
  const leave = () => {
    if (dirty && saveAction) setAsking(true);
    else onBack();
  };
  const head =
    useChrome() +
    2 +
    (topNote ? 1 + textRows(topNote, columns) : 0) +
    (error ? textRows(`✗ ${error}`, columns) : 0) +
    (busy ? 1 : 0);
  const { reserved, showNote, showHint } = chromeFor({ rows, columns, head, hint, note });

  useInput(
    (_, key) => {
      if (key.escape && editing) {
        setV((p) => ({ ...p, [editing]: backup }));
        setEditing(null);
      }
    },
    { isActive: editing !== null },
  );

  const setField = (k: string, val: string) => setV((p) => ({ ...p, [k]: val }));

  const runAction = (a: FormAction) => {
    if (busy) return;
    const r = a.run(v, setField);
    if (r instanceof Promise) {
      setBusy(true);
      setError("");
      r.then(
        (m) => setError(typeof m === "string" ? m : ""),
        (e) => setError((e as Error).message),
      ).finally(() => setBusy(false));
    } else setError(typeof r === "string" ? r : "");
  };

  const items: MenuItem[] = [
    ...fields.map((f): MenuItem => {
      if (f.options?.length) {
        const opts = f.options;
        const cycle = (d: 1 | -1) => {
          const i = Math.max(0, opts.indexOf(v[f.key] ?? ""));
          setField(f.key, opts[(((i + d) % opts.length) + opts.length) % opts.length]!);
          setError("");
        };
        return {
          label: f.label,
          value: v[f.key] ? <Text>{v[f.key]}</Text> : <Text dimColor>- not set -</Text>,
          onSelect: () => cycle(1),
          onLeft: () => cycle(-1),
          onRight: () => cycle(1),
        };
      }
      return {
        label: f.label,
        value:
          editing === f.key ? (
            <TextInput
              value={v[f.key] ?? ""}
              mask={f.secret ? "*" : undefined}
              onChange={(s) => setV((p) => ({ ...p, [f.key]: s }))}
              onSubmit={() => setEditing(null)}
            />
          ) : v[f.key] ? (
            <Text>{f.secret ? maskSecret(v[f.key]!) : v[f.key]}</Text>
          ) : (
            <Text dimColor>- not set -</Text>
          ),
        onSelect: () => {
          setBackup(v[f.key] ?? "");
          setEditing(f.key);
          setError("");
        },
      };
    }),
    ...actions.map(
      (a): MenuItem => ({
        label: a.label,
        onSelect: () => runAction(a),
      }),
    ),
  ];

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        {title}
      </Text>
      {topNote ? (
        <Text dimColor wrap="wrap">
          {topNote}
        </Text>
      ) : null}
      <Box marginTop={1}>
        {asking ? (
          <Box flexDirection="column">
            <Text bold>Save changes?</Text>
            <Menu
              items={[
                {
                  label: "Yes",
                  onSelect: () => {
                    setAsking(false);
                    runAction(saveAction!);
                  },
                },
                { label: "No", onSelect: onBack },
              ]}
              onBack={() => setAsking(false)}
              cursorKey={undefined}
              reserved={reserved}
            />
          </Box>
        ) : (
        <Menu
          items={items}
          onBack={leave}
          isActive={editing === null}
          cursorKey={menuKey}
          reserved={reserved}
        />
        )}
      </Box>
      {busy ? <Text dimColor>working…</Text> : null}
      {error ? <Text bold>✗ {error}</Text> : null}
      {showNote ? <Hint>{note}</Hint> : null}
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
