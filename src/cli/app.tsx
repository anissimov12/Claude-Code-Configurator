#!/usr/bin/env bun
/* src/cli/app.tsx (main TUI (React/Ink base), point)*/
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { render, Box, Text, Spacer, useApp, useInput, useStdout } from "ink";
import TextInput from "ink-text-input";
import {
  existsSync,
} from "node:fs";
import {
  autostartInstalled,
  importToolsFromLog,
  LEAN_DISABLED,
  loadToolsCatalog,
  toolEntries,
  type ToolCatalog,
  fetchContextWindow,
  installAutostart,
  loadRouter,
  makeId,
  readActiveId,
  readLog,
  removeAutostart,
  routerHealth,
  routerUrl,
  runRouter,
  saveRouter,
  startRouter,
  stopRouter,
  SYSTEM_LOG_FILE,
  pickSearchProvider,
  runSearch,
  SEARCH_KINDS,
  SEARCH_KIND_INFO,
  type RouterConfig,
  type RouterModels,
  type RouterProvider,
  type SearchKind,
  type SearchProvider,
} from "../router";

import { APP_VERSION, CONFIG_PATH, loadConfig, saveConfig, withEnv, withLoginHelper, type Json, type Env } from "../config";

/* MARK: model aliases
*/

// The sonnet / opus / fable / haiku aliases
const ALIASES = [
  { key: "sonnet", env: "ANTHROPIC_DEFAULT_SONNET_MODEL", name: "Sonnet" },
  { key: "opus", env: "ANTHROPIC_DEFAULT_OPUS_MODEL", name: "Opus" },
  { key: "fable", env: "ANTHROPIC_DEFAULT_FABLE_MODEL", name: "Fable" },
  { key: "haiku", env: "ANTHROPIC_DEFAULT_HAIKU_MODEL", name: "Haiku" },
] as const;

interface FormValues {
  baseUrl: string;
  apiKey: string;
  model: string; // ANTHROPIC_MODEL (optional: aliases alone can work)
  sonnet: string;
  opus: string;
  fable: string;
  haiku: string;
}

/* MARK: providers
*/

// only providers with an Anthropic-compatible Messages API (Anthropic), maybe im add router, for openAI-Api
interface Provider {
  id: string;
  name: string;
  kind: "official" | "preset" | "custom";
  baseUrl: string;
  emptyApiKey?: boolean; // OpenRouter wants ANTHROPIC_API_KEY=""
  models: Pick<FormValues, "model" | "sonnet" | "opus" | "fable" | "haiku">;
}

const none = { model: "", sonnet: "", opus: "", fable: "", haiku: "" };
const same = (m: string) => ({ model: "", sonnet: m, opus: m, fable: "", haiku: m });

const OFFICIAL: Provider = {
  id: "anthropic", name: "Anthropic (official)", kind: "official", baseUrl: "", models: none,
};
const CUSTOM: Provider = {
  id: "custom", name: "Custom Endpoint", kind: "custom", baseUrl: "", models: none,
};
const PROVIDERS: Provider[] = [
  OFFICIAL,
  {
    id: "openrouter", name: "OpenRouter", kind: "preset", emptyApiKey: true,
    baseUrl: "https://openrouter.ai/api",
    models: {
      model: "", fable: "",
      sonnet: "anthropic/claude-sonnet-4.5",
      opus: "anthropic/claude-opus-4.1",
      haiku: "anthropic/claude-haiku-4.5",
    },
  },
  {
    id: "deepseek", name: "DeepSeek", kind: "preset",
    baseUrl: "https://api.deepseek.com/anthropic",
    models: same("deepseek-chat"),
  },
  {
    id: "moonshot", name: "Moonshot (Kimi)", kind: "preset",
    baseUrl: "https://api.moonshot.ai/anthropic",
    models: same("kimi-k2-turbo-preview"),
  },
  {
    id: "zai", name: "Z.AI (GLM)", kind: "preset",
    baseUrl: "https://api.z.ai/api/anthropic",
    models: { model: "", fable: "", sonnet: "glm-4.6", opus: "glm-4.6", haiku: "glm-4.5-air" },
  },
  {
    id: "minimax", name: "MiniMax", kind: "preset",
    baseUrl: "https://api.minimax.io/anthropic",
    models: same("MiniMax-M2"),
  },
  CUSTOM,
];

const trimSlash = (s: string) => s.replace(/\/+$/, "");

function detectProvider(env: Env): Provider {
  const url = env.ANTHROPIC_BASE_URL;
  if (!url) return OFFICIAL;
  return (
    PROVIDERS.find((p) => p.kind === "preset" && trimSlash(p.baseUrl) === trimSlash(url)) ??
    CUSTOM
  );
}

function readForm(env: Env): FormValues {
  return {
    baseUrl: env.ANTHROPIC_BASE_URL ?? "",
    apiKey: env.ANTHROPIC_AUTH_TOKEN ?? "",
    model: env.ANTHROPIC_MODEL ?? "",
    sonnet: env.ANTHROPIC_DEFAULT_SONNET_MODEL ?? "",
    opus: env.ANTHROPIC_DEFAULT_OPUS_MODEL ?? "",
    fable: env.ANTHROPIC_DEFAULT_FABLE_MODEL ?? "",
    // ANTHROPIC_SMALL_FAST_MODEL - the deprecated ancestor of HAIKU
    haiku: env.ANTHROPIC_DEFAULT_HAIKU_MODEL ?? env.ANTHROPIC_SMALL_FAST_MODEL ?? "",
  };
}

const PROVIDER_ENV = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_SMALL_FAST_MODEL",
  ...ALIASES.map((a) => a.env),
];

function applyProvider(cfg: Json, p: Provider, v: FormValues): Json {
  return withEnv(cfg, (env) => {
    for (const k of PROVIDER_ENV) delete env[k];

    const set = (k: string, val: string) => {
      if (val.trim()) env[k] = val.trim();
    };
    set("ANTHROPIC_MODEL", v.model);
    for (const a of ALIASES) set(a.env, v[a.key]);

    if (p.kind === "official") {
      if (env.ANTHROPIC_API_KEY === "") delete env.ANTHROPIC_API_KEY;
      return;
    }
    // so the official key is never sent to a third-party provider by accident
    delete env.ANTHROPIC_API_KEY;
    env.ANTHROPIC_BASE_URL = v.baseUrl.trim();
    if (v.apiKey.trim()) env.ANTHROPIC_AUTH_TOKEN = v.apiKey.trim(); // key is optional
    if (p.emptyApiKey) env.ANTHROPIC_API_KEY = "";
  });
}

/* MARK: modelPicker, meow
*/

// modelPicker: { options: [{ model, label?, description? }], replaceBuiltInOptions? }
interface PickerEntry {
  model: string;
  label?: string;
  description?: string;
}

function readPicker(cfg: Json): { options: PickerEntry[]; replace: boolean } {
  const mp = cfg.modelPicker ?? {};
  const options: PickerEntry[] = Array.isArray(mp.options)
    ? mp.options.filter((o: any) => o && typeof o.model === "string")
    : [];
  return { options, replace: mp.replaceBuiltInOptions === true };
}

function writePicker(cfg: Json, options: PickerEntry[], replace: boolean): Json {
  const next: Json = structuredClone(cfg);
  if (options.length === 0) delete next.modelPicker;
  else next.modelPicker = { ...(next.modelPicker ?? {}), options, replaceBuiltInOptions: replace };
  return next;
}

const strip1m = (m: string) => m.replace(/\[1m\]$/i, "");

function splitModel(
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

const provLabel = (p: RouterProvider, all: RouterProvider[]) =>
  all.filter((x) => x.name === p.name).length > 1 ? `${p.name} (${p.id})` : p.name;

const fmtTokens = (n: number) =>
  n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);

/* MARK: othr settings
*/

const BOOL_SETTINGS = [
  { key: "DISABLE_TELEMETRY", label: "Disable telemetry" },
  { key: "DISABLE_ERROR_REPORTING", label: "Disable error reporting" },
  { key: "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", label: "Disable non-essential traffic" },
  { key: "DISABLE_AUTOUPDATER", label: "Disable auto-updater" },
];
const PRIVACY_KEYS = BOOL_SETTINGS.slice(0, 3).map((s) => s.key);

const NUM_SETTINGS = [
  { key: "CLAUDE_CODE_MAX_OUTPUT_TOKENS", label: "Max output tokens" },
  { key: "MAX_THINKING_TOKENS", label: "Max thinking tokens" },
  { key: "API_TIMEOUT_MS", label: "API timeout (ms)" },
];

const isOn = (env: Env, k: string) => env[k] === "1" || env[k] === "true";

/* MARK: ui components
*/

const maskSecret = (s: string) =>
  s.length <= 8 ? "•".repeat(s.length) : `${s.slice(0, 4)}…${s.slice(-4)}`;

interface MenuItem {
  label: string;
  /** checkbox to the left of the label: [x] / [ ]; omitted when undefined */
  flag?: boolean;
  value?: ReactNode;
  onSelect: () => void;
  onLeft?: () => void;
  onRight?: () => void;
}

export const clampIndex = (i: number, len: number) =>
  len <= 0 ? 0 : Math.min(Math.max(i, 0), len - 1);

export const stickyCursor = new Map<string, number>();
export const testSize = { rows: 0, columns: 0 };

function useTerminal(fallback = 24) {
  const { stdout } = useStdout();
  const [size, setSize] = useState(() => ({
    rows: stdout?.rows || fallback,
    columns: stdout?.columns || 80,
  }));

  useEffect(() => {
    if (!stdout?.on) return;
    const onResize = () =>
      setSize({ rows: stdout.rows || fallback, columns: stdout.columns || 80 });
    stdout.on("resize", onResize);
    onResize();
    return () => void stdout.off("resize", onResize);
  }, [stdout, fallback]);

  return {
    rows: testSize.rows || (size.rows > 0 ? size.rows : fallback),
    columns: testSize.columns || size.columns,
  };
}

const textRows = (text: string, columns: number) =>
  Math.max(1, Math.ceil(text.length / Math.max(10, columns - 2))); // paddingX={1}

const SLACK = 1;
const LIST_FLOOR = 5;
const ROOMY_ROWS = 24;

const sliceRows = (n: number, space: number) => {
  const show = space >= n ? n : Math.max(0, space - 1);
  return { show, more: n - show };
};
const chromeFor = ({
  rows,
  columns,
  head,
  hint,
  note,
}: {
  rows: number;
  columns: number;
  head: number;
  hint: string;
  note?: string;
}) => {
  const hintRows = 1 + textRows(hint, columns); // the hint sits under its own blank
  const noteRows = note ? 1 + textRows(note, columns) : 0;
  const room = rows - head;
  const showHint = room - hintRows >= LIST_FLOOR;
  const showNote =
    noteRows > 0 && rows >= ROOMY_ROWS && room - hintRows - noteRows >= LIST_FLOOR;
  return {
    showHint,
    showNote,
    reserved: head + (showHint ? hintRows : 0) + (showNote ? noteRows : 0) + SLACK,
  };
};

const ChromeContext = createContext(3);
const useChrome = () => useContext(ChromeContext);

/** unselected rows: a mild grey - darker than the cursor row, but much lighter than chalk.dim */
const ROW_MUTED = "#a6a6a6";

export function Menu({
  items,
  onBack,
  isActive = true,
  cursorKey,
  reserved = 6,
  maxRows,
  onCursor,
}: {
  items: MenuItem[];
  onBack?: () => void;
  isActive?: boolean;
  cursorKey?: string;
  reserved?: number;
  maxRows?: number;
  /** reports every cursor change; lets a list reorder itself under the cursor */
  onCursor?: (index: number) => void;
}) {
  const { rows, columns } = useTerminal();
  const len = items.length;

  const capacity = Math.max(1, maxRows ?? rows - reserved);
  const overflowing = len > capacity && capacity >= 3;
  const maxVisible = len <= capacity ? capacity : Math.max(1, capacity - (overflowing ? 2 : 0));
  const height = Math.max(1, Math.min(maxVisible, len || 1));

  const [view, setView] = useState(() => ({
    cursor: clampIndex(cursorKey ? (stickyCursor.get(cursorKey) ?? 0) : 0, len),
    start: 0,
  }));

  const cursor = clampIndex(view.cursor, len);
  // the parent may rebuild the list around the cursor (Model list "Change position");
  // onCursor is not a dependency: parents pass inline arrows
  useEffect(() => {
    onCursor?.(cursor);
  }, [cursor]);
  let start = Math.min(Math.max(view.start, 0), Math.max(0, len - height));
  if (cursor < start) start = cursor;
  else if (cursor >= start + height) start = cursor - height + 1;

  const move = (step: number, wrap = false) => {
    setView((v) => {
      const from = clampIndex(v.cursor, len);
      const to = wrap ? (((from + step) % len) + len) % len : clampIndex(from + step, len);
      let s = Math.min(Math.max(v.start, 0), Math.max(0, len - height));
      if (to < s) s = to;
      else if (to >= s + height) s = to - height + 1;
      if (cursorKey) stickyCursor.set(cursorKey, to);
      return { cursor: to, start: s };
    });
  };

  useInput(
    (input, key) => {
      if (!len) {
        if (key.escape || key.leftArrow) onBack?.();
        return;
      }
      const it = items[cursor];
      // key.meta is also true for Escape, and Escape arrives as input === "".
      const plain = !key.meta && !key.ctrl && input.length === 1;
      if (key.upArrow || (plain && input === "k")) move(-1, true);
      else if (key.downArrow || (plain && input === "j")) move(1, true);
      else if (key.home || (plain && input === "g")) move(-len);
      else if (key.end || (plain && input === "G")) move(len);
      else if (key.return) it?.onSelect();
      else if (key.rightArrow) (it?.onRight ?? it?.onSelect)?.();
      else if (key.leftArrow) (it?.onLeft ?? onBack)?.();
      else if (key.escape) onBack?.();
    },
    { isActive },
  );

  const labelWidth = Math.max(12, Math.min(40, columns - 20));

  return (
    <Box flexDirection="column">
      {overflowing && <Text dimColor>{start > 0 ? `↑ ${start} more` : " "}</Text>}
      {items.slice(start, start + height).map((it, i) => {
        const idx = start + i;
        const sel = idx === cursor;
        // unselected rows are muted grey; the cursor row stays bold and full-bright
        const muted = sel ? undefined : ROW_MUTED;
        return (
          <Box key={idx}>
            <Text bold={sel} color={muted}>
              {sel ? "❯ " : "  "}
            </Text>
            <Box width={labelWidth}>
              <Text bold={sel} color={muted} wrap="truncate-end">
                {it.flag !== undefined ? `${it.flag ? "[x]" : "[ ]"} ` : ""}
                {it.label}
              </Text>
            </Box>
            {it.value !== undefined && (
              <Text color={muted} wrap="truncate-end">
                {it.value}
              </Text>
            )}
          </Box>
        );
      })}
      {overflowing && (
        <Box>
          <Text dimColor>{start + height < len ? `↓ ${len - start - height} more` : " "}</Text>
          <Spacer />
          <Text dimColor>
            {cursor + 1}/{len}
          </Text>
        </Box>
      )}
    </Box>
  );
}

const Hint = ({ children }: { children: ReactNode }) => (
  <Box marginTop={1}>
    <Text dimColor>{children}</Text>
  </Box>
);

const NAV_HINT = "↑↓/jk select · Home/End · →/Enter open · ←/Esc back";
const EDIT_HINT = "Enter - confirm · Esc - cancel";
const MOVE_HINT = "↑↓/jk move the model · Enter - apply position · Esc - cancel";

const PICKER_NOTE = "Order = order in /model (requires Claude Code ≥ 2.1.242). Each model is bound to its provider: the router sends it there. Read only from user/managed settings, not from project/local. Applies on the next claude launch.";
const RESTRICTED = "! The config has availableModels - it may hide rows from this list.";

/* MARK: generic form 
*/

interface FieldDef {
  key: string;
  label: string;
  secret?: boolean;
  options?: string[];
}
interface FormAction {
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
  menuKey,
}: {
  title: string;
  fields: FieldDef[];
  initial: Record<string, string>;
  actions: FormAction[];
  onBack: () => void;
  note?: string;
  menuKey?: string;
}) {
  const [v, setV] = useState<Record<string, string>>(initial);
  const [editing, setEditing] = useState<string | null>(null);
  const [backup, setBackup] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { rows, columns } = useTerminal();
  const hint = editing ? EDIT_HINT : NAV_HINT;
  const head =
    useChrome() + 2 + (error ? textRows(`✗ ${error}`, columns) : 0) + (busy ? 1 : 0);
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
        onSelect: () => {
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
        },
      }),
    ),
  ];

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        {title}
      </Text>
      <Box marginTop={1}>
        <Menu
          items={items}
          onBack={onBack}
          isActive={editing === null}
          cursorKey={menuKey}
          reserved={reserved}
        />
      </Box>
      {busy ? <Text dimColor>working…</Text> : null}
      {error ? <Text bold>✗ {error}</Text> : null}
      {showNote ? <Hint>{note}</Hint> : null}
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}

/* scr: provider
*/

function ProviderForm({
  provider,
  initial,
  onSave,
  onCancel,
}: {
  provider: Provider;
  initial: FormValues;
  onSave: (v: FormValues) => void;
  onCancel: () => void;
}) {
  const official = provider.kind === "official";

  const fields: FieldDef[] = [
    ...(official
      ? []
      : [
          { key: "baseUrl", label: "Base URL" },
          { key: "apiKey", label: "API key", secret: true },
        ]),
    { key: "model", label: "Primary model (optional)" },
    ...ALIASES.map((a) => ({
      key: a.key as string,
      label: `Alias: ${a.name}${a.key === "haiku" ? " (background tasks)" : ""}`,
    })),
  ];

  const save = (v: Record<string, string>) => {
    const f = v as unknown as FormValues;
    if (!official) {
      if (!/^https?:\/\/\S+$/.test(f.baseUrl.trim()))
        return "Base URL must start with http:// or https://";
    }
    onSave(f);
  };

  return (
    <Form
      title={provider.name}
      menuKey={`form:${provider.id}`}
      fields={fields}
      initial={initial as unknown as Record<string, string>}
      onBack={onCancel}
      actions={[
        { label: "✔ Save", run: save },
        { label: "← Cancel", run: onCancel },
      ]}
      note={
        official
          ? "Empty = the alias points at the built-in model. All empty + Save = full reset."
          : "An empty alias stays built-in (claude-*), and a third-party server may not know that ID: set Sonnet/Opus/Haiku."
      }
    />
  );
}

/* MARK: scr: the /model list
*/

function PickerScreen({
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

/* MARK: scr: settings
*/

function Settings({
  env,
  apply,
  router,
  onMaxContext,
  onHideLogin,
  onSuffix1m,
  onBack,
}: {
  env: Env;
  apply: (changes: Record<string, string | null>, msg: string) => void;
  router: RouterConfig;
  onMaxContext: (text: string) => void;
  onHideLogin: () => void;
  onSuffix1m: () => void;
  onBack: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const { rows, columns } = useTerminal();
  const hint = editing
    ? "Digits only · empty = default · " + EDIT_HINT
    : "↑↓ select · ←/→/Enter toggle · Enter on a number - edit · Esc back";
  const { reserved, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 2, // app frame, title, the blank under it
    hint,
  });

  useInput(
    (_, key) => {
      if (key.escape) setEditing(null);
    },
    { isActive: editing !== null },
  );

  const allPrivate = PRIVACY_KEYS.every((k) => isOn(env, k));

  const items: MenuItem[] = [
    {
      label: "Privacy: disable everything",
      flag: allPrivate,
      onSelect: () =>
        apply(
          Object.fromEntries(PRIVACY_KEYS.map((k) => [k, allPrivate ? null : "1"])),
          allPrivate
            ? "Telemetry and traffic enabled"
            : "Telemetry, reports and extra traffic disabled",
        ),
    },
    ...BOOL_SETTINGS.map((s): MenuItem => {
      const on = isOn(env, s.key);
      const toggle = () => apply({ [s.key]: on ? null : "1" }, `${s.label}: ${on ? "off" : "on"}`);
      return { label: s.label, flag: on, onSelect: toggle, onLeft: toggle, onRight: toggle };
    }),
    {
      label: "Hide “Not logged in” notice",
      flag: router.hideLogin,
      onSelect: onHideLogin,
      onLeft: onHideLogin,
      onRight: onHideLogin,
    },
    {
      label: "1M suffix in /model (Beta)",
      flag: router.suffix1m,
      onSelect: onSuffix1m,
      onLeft: onSuffix1m,
      onRight: onSuffix1m,
    },
    {
      label: "Max context, all models",
      value:
        editing === "maxContext" ? (
          <TextInput
            value={draft}
            onChange={(x) => setDraft(x.replace(/\D/g, ""))}
            onSubmit={() => {
              onMaxContext(draft);
              setEditing(null);
            }}
          />
        ) : router.maxContext ? (
          <Text>{router.maxContext} tokens</Text>
        ) : (
          <Text dimColor>no cap</Text>
        ),
      onSelect: () => {
        setDraft(router.maxContext ? String(router.maxContext) : "");
        setEditing("maxContext");
      },
    },
    ...NUM_SETTINGS.map(
      (s): MenuItem => ({
        label: s.label,
        value:
          editing === s.key ? (
            <TextInput
              value={draft}
              onChange={(x) => setDraft(x.replace(/\D/g, ""))}
              onSubmit={() => {
                apply({ [s.key]: draft || null }, draft ? `${s.label}: ${draft}` : `${s.label}: default`);
                setEditing(null);
              }}
            />
          ) : env[s.key] ? (
            <Text>{env[s.key]}</Text>
          ) : (
            <Text dimColor>default</Text>
          ),
        onSelect: () => {
          setDraft(env[s.key] ?? "");
          setEditing(s.key);
        },
      }),
    ),
    { label: "← Back", onSelect: onBack },
  ];

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Settings
      </Text>
      <Box marginTop={1}>
        <Menu
          items={items}
          onBack={onBack}
          isActive={editing === null}
          cursorKey="settings"
          reserved={reserved}
        />
      </Box>
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}

/* MARK: scr: claude tools
*/

const kTok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

function ToolsScreen({
  router,
  setRouter,
  notify,
  onBack,
}: {
  router: RouterConfig;
  setRouter: (next: RouterConfig) => boolean;
  notify: (ok: boolean, text: string) => void;
  onBack: () => void;
}) {
  const [cat, setCat] = useState<ToolCatalog>(() => loadToolsCatalog());
  const { rows, columns } = useTerminal();
  const hint = "↑↓/jk select · ←/→/Enter toggle · Esc back · applies to the next request";
  const { reserved, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 3, // app frame, title, summary line
    hint,
  });

  // tools Claude Code announces appear here as soon as the router has seen a request
  useEffect(() => {
    const t = setInterval(() => setCat(loadToolsCatalog()), 2000);
    return () => clearInterval(t);
  }, []);

  const entries = toolEntries(cat, router.disabledTools);
  const off = new Set(router.disabledTools);
  const enabled = entries.filter((e) => !off.has(e.name));
  const sum = (list: typeof entries) => list.reduce((n, e) => n + e.tokens, 0);

  const save = (disabledTools: string[], msg: string) => {
    if (setRouter({ ...router, disabledTools })) notify(true, msg);
  };
  const toggle = (name: string) => {
    const wasOff = off.has(name);
    save(
      wasOff ? router.disabledTools.filter((n) => n !== name) : [...router.disabledTools, name],
      `${name}: ${wasOff ? "enabled" : "disabled"}: applies to the next request`,
    );
  };
  const importLog = () => {
    let r: ReturnType<typeof importToolsFromLog>;
    try {
      r = importToolsFromLog();
    } catch (e) {
      return notify(false, `Import failed: ${(e as Error).message}`);
    }
    if (r.ok) {
      try {
        setCat(loadToolsCatalog());
      } catch {}
      return notify(true, `Imported ${r.count} tools from system-prompts.log`);
    }
    const msg: Record<string, string> = {
      missing: `${SYSTEM_LOG_FILE} does not exist yet - run Claude Code through the router first (with "Log system prompts")`,
      empty: "system-prompts.log is empty - nothing to import",
      "no-tools": "No tool definitions found in system-prompts.log (file is damaged or has no tools)",
      unreadable: `Cannot read system-prompts.log${r.detail ? `: ${r.detail}` : ""}`,
    };
    notify(false, msg[r.reason] ?? "Import failed");
  };
  const items: MenuItem[] = [
    { label: "Enable all", value: <Text dimColor>{entries.length} tools</Text>, onSelect: () => save([], "All tools enabled") },
    {
      label: "Lean preset",
      value: <Text dimColor>disable rarely used</Text>,
      onSelect: () => save([...LEAN_DISABLED], `Lean preset: ${LEAN_DISABLED.length} tools disabled`),
    },
    { label: "Import from system-prompts.log", onSelect: importLog },
    ...entries.map((e): MenuItem => {
      const on = !off.has(e.name);
      const t = () => toggle(e.name);
      return {
        label: e.name,
        flag: on,
        value: (
          <Text dimColor>
            {e.group}
            {e.tokens ? ` · ~${kTok(e.tokens)} tok` : ""}
          </Text>
        ),
        onSelect: t,
        onLeft: t,
        onRight: t,
      };
    }),
    { label: "← Back", onSelect: onBack },
  ];

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Claude Tools Enable (BETA)
      </Text>
      <Text dimColor wrap="truncate-end">
        Sent to model: {enabled.length}/{entries.length} tools · ~{kTok(sum(enabled))} of ~{kTok(sum(entries))} tok/request
        {entries.some((e) => !e.tokens) ? " · sizes appear after the 1st request" : ""}
      </Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} cursorKey="tools" reserved={reserved} />
      </Box>
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}

/* MARK: scr: read-only view 
*/

export function ViewScreen({ cfg, onBack }: { cfg: Json; onBack: () => void }) {
  useInput(() => onBack());
  const { rows, columns } = useTerminal();
  const env: Env = cfg.env ?? {};
  const keys = Object.keys(env);
  const picker = readPicker(cfg);
  const head = useChrome() + 2; // the "env in …" title and the blank under it
  const { reserved, showHint } = chromeFor({ rows, columns, head, hint: "Any key - back" });

  const room = Math.max(0, rows - reserved);
  const envSpace = Math.min(room, Math.max(1, Math.ceil(room / 2)));
  const envFit = sliceRows(keys.length || 1, envSpace);
  const envMore = keys.length ? envFit.more : 0; // "(empty)" is one row, not a list
  const pickerSpace = Math.max(0, room - envSpace);
  const pickerBody = Math.max(0, pickerSpace - 2); // the blank above it + the title
  const pickerFit = sliceRows(picker.options.length, Math.max(0, pickerBody - 1)); // flag line

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        env in {CONFIG_PATH}
      </Text>
      <Box marginTop={1} flexDirection="column">
        {keys.length === 0
          ? envFit.show > 0 && <Text dimColor>(empty)</Text>
          : keys.slice(0, envFit.show).map((k) => (
              <Text key={k} wrap="truncate-end">
                <Text bold>{k}</Text>=
                {/TOKEN|KEY/.test(k) && env[k] ? maskSecret(String(env[k])) : JSON.stringify(env[k])}
              </Text>
            ))}
        {envMore > 0 && <Text dimColor>… +{envMore} more (use a taller terminal)</Text>}
      </Box>
      {pickerBody > 0 && (
        <Box marginTop={1} flexDirection="column">
          <Text bold wrap="truncate-end">
            modelPicker
          </Text>
          {picker.options.length === 0 ? (
            <Text dimColor>(not set)</Text>
          ) : (
            <>
              <Text>replaceBuiltInOptions = {String(picker.replace)}</Text>
              {picker.options.slice(0, pickerFit.show).map((o, i) => (
                <Text key={i} wrap="truncate-end">
                  {i + 1}. {o.model}
                  {o.label ? <Text dimColor> - {o.label}</Text> : null}
                </Text>
              ))}
              {pickerFit.more > 0 && (
                <Text dimColor>… +{pickerFit.more} more (use a taller terminal)</Text>
              )}
            </>
          )}
        </Box>
      )}
      {showHint ? <Hint>Any key: back</Hint> : null}
    </Box>
  );
}

/* MARK: router (Claude Code -> local proxy -> any OpenAI-compatible provider)
*/

// everything the router takes over in settings.json while it is on
const ROUTER_ENV = [...PROVIDER_ENV, "ANTHROPIC_API_KEY"];

function routerEnvOn(cfg: Json, r: RouterConfig): { cfg: Json; backup: Record<string, string> } {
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

function routerEnvOff(cfg: Json, r: RouterConfig): Json {
  return withEnv(cfg, (env) => {
    for (const k of ROUTER_ENV) delete env[k];
    Object.assign(env, r.backup ?? {});
  });
}

/** the provider of the model that was chosen last (falls back to the first/default one) */
const activeOf = (r: RouterConfig, id = readActiveId()) =>
  r.providers.find((p) => p.id === id) ??
  r.providers.find((p) => p.id === r.active) ??
  r.providers[0];

interface Preset {
  name: string;
  baseUrl: string;
  model?: string;
  maxTokens?: string;
}

// any OpenAI-compatible endpoint works; these only save typing
const PRESETS: Preset[] = [
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", maxTokens: "8192" },
  { name: "Groq", baseUrl: "https://api.groq.com/openai/v1" },
  { name: "Together", baseUrl: "https://api.together.xyz/v1" },
  { name: "Mistral", baseUrl: "https://api.mistral.ai/v1" },
  { name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { name: "Ollama (local)", baseUrl: "http://localhost:11434/v1" },
  { name: "LM Studio (local)", baseUrl: "http://localhost:1234/v1" },
  { name: "Custom (OpenAI-compatible)", baseUrl: "" },
];

type RSub =
  | { n: "home" }
  | { n: "providers" }
  | { n: "presets" }
  | { n: "form"; id: string | null; preset?: Preset }
  | { n: "log" }
  | { n: "tools" }
  | { n: "search" }
  | { n: "sprovs" }
  | { n: "spresets" }
  | { n: "sform"; id: string | null; kind?: SearchKind };

const ROUTER_NOTE =
  "Claude Code -> router (127.0.0.1) -> your OpenAI-compatible provider, translated live. " +
  "The active provider is the one the chosen model is bound to (pick it in /model; set the binding in Model list). " +
  "Scale usage: Claude Code sees token usage relative to each model's real context window, so its meter and auto-compact follow the model. " +
  "Restart Claude Code after turning the router on/off.";

function LogScreen({ onBack }: { onBack: () => void }) {
  useInput(() => onBack());
  const { rows, columns } = useTerminal();
  const { reserved, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 2,
    hint: "Any key: back",
  });
  const lines = readLog(Math.max(1, rows - reserved));
  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Router log
      </Text>
      <Box marginTop={1} flexDirection="column">
        {lines.length ? (
          lines.map((l, i) => (
            <Text key={i} wrap="truncate-end">
              {l}
            </Text>
          ))
        ) : (
          <Text dimColor>(empty)</Text>
        )}
      </Box>
      {showHint ? <Hint>Any key: back</Hint> : null}
    </Box>
  );
}

function RouterScreen({
  router,
  setRouter,
  cfg,
  commit,
  notify,
  onBack,
}: {
  router: RouterConfig;
  setRouter: (next: RouterConfig) => boolean;
  cfg: Json;
  commit: (next: Json, msg: string) => boolean;
  notify: (ok: boolean, text: string) => void;
  onBack: () => void;
}) {
  const [sub, setSub] = useState<RSub>({ n: "home" });
  const [alive, setAlive] = useState<boolean | null>(null);
  const [activeId, setActiveId] = useState(() => readActiveId());
  const [busy, setBusy] = useState(false);
  const [editPort, setEditPort] = useState<string | null>(null);
  const [auto, setAuto] = useState(() => autostartInstalled());
  const { rows, columns } = useTerminal();
  const chrome = useChrome();

  useEffect(() => {
    let on = true;
    const tick = async () => {
      const ok = await routerHealth(router.port);
      if (on) {
        setAlive(ok);
        setActiveId(readActiveId());
      }
    };
    void tick();
    const t = setInterval(tick, 1500);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [router.port]);

  useInput(
    (_, key) => {
      if (key.escape) setEditPort(null);
    },
    { isActive: editPort !== null },
  );

  const run = async (job: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await job();
    } catch (e) {
      notify(false, (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const goTools = () => {
    setSub({ n: "tools" });
  };

  const turnOn = () =>
    run(async () => {
      if (!router.providers.length) return notify(false, "Add a provider first");
      if (!router.providers.some((p) => p.id === router.active)) return notify(false, "Add a provider first");
      notify(true, "Starting router…");
      const on: RouterConfig = { ...router, enabled: true };
      const env = routerEnvOn(cfg, on);
      on.backup = env.backup;
      if (!setRouter(on)) return; // router.json must exist before the process reads it
      if (!commit(env.cfg, "")) {
        setRouter(router); // roll back: settings.json was not touched
        return;
      }
      installAutostart();
      const ok = await startRouter(on);
      setAuto(autostartInstalled());
      notify(ok, ok ? "Router on" : "Router did not start: see the log");
    });

  const turnOff = () =>
    run(async () => {
      notify(true, "Stopping router…");
      if (!commit(routerEnvOff(cfg, router), "")) return; // settings first: never leave Claude Code on a dead port
      setRouter({ ...router, enabled: false, backup: undefined });
      await stopRouter(router);
      removeAutostart();
      setAuto(false);
      notify(true, "Router off - previous provider settings restored");
    });

  const toggle = () => (router.enabled ? turnOff() : turnOn());

  const applyPort = (text: string) =>
    run(async () => {
      const port = Number(text);
      if (!Number.isInteger(port) || port < 1024 || port > 65535)
        return notify(false, "Port must be 1024–65535");
      if (port === router.port) return;
      const next = { ...router, port };
      if (!router.enabled) {
        if (setRouter(next)) notify(true, `Port: ${port}`);
        return;
      }
      await stopRouter(router);
      const env = routerEnvOn(cfg, next);
      if (!setRouter(next) || !commit(env.cfg, "")) return;
      const ok = await startRouter(next);
      notify(ok, ok ? `Port: ${port} - restart Claude Code` : "Router did not start: see the log");
    });

  const toggleAuto = () =>
    run(async () => {
      if (auto) {
        removeAutostart();
        setAuto(false);
        notify(true, "Autostart: off - removed from Windows startup");
      } else {
        const ok = installAutostart();
        setAuto(autostartInstalled());
        notify(ok, ok ? "Autostart: on - router starts hidden with Windows" : "Autostart: could not write the startup entry");
      }
    });

  const toggleScale = () => {
    const scaleUsage = !router.scaleUsage;
    if (setRouter({ ...router, scaleUsage }))
      notify(true, `Scale usage to context window: ${scaleUsage ? "on" : "off"} - applies immediately`);
  };

  const toggleSysLog = () => {
    const logSystemPrompts = !router.logSystemPrompts;
    if (setRouter({ ...router, logSystemPrompts }))
      notify(
        true,
        logSystemPrompts
          ? `Log system prompts: on - ${SYSTEM_LOG_FILE} (applies immediately)`
          : "Log system prompts: off - applies immediately",
      );
  };

  /* WebSearch hook: search provider form */
  if (sub.n === "sform") {
    const ws = router.webSearch;
    const ex = sub.id ? ws.providers.find((p) => p.id === sub.id) : undefined;
    const kind0: SearchKind = ex?.kind ?? sub.kind ?? "tavily";
    const labels = SEARCH_KINDS.map((k) => SEARCH_KIND_INFO[k].label);
    const kindOf = (label: string): SearchKind =>
      SEARCH_KINDS.find((k) => SEARCH_KIND_INFO[k].label === label) ?? "tavily";
    const initial: Record<string, string> = {
      name: ex?.name ?? SEARCH_KIND_INFO[kind0].label.replace(/ \(.*\)$/, ""),
      kind: SEARCH_KIND_INFO[kind0].label,
      baseUrl: ex?.baseUrl ?? "",
      apiKey: ex?.apiKey ?? "",
      maxResults: ex?.maxResults ?? "",
    };
    const fields: FieldDef[] = [
      { key: "name", label: "Name" },
      { key: "kind", label: "Kind", options: labels },
      { key: "baseUrl", label: "Base URL (empty = default of the kind)" },
      { key: "apiKey", label: "API key", secret: true },
      { key: "maxResults", label: "Results per search (empty = 8)" },
    ];
    const build = (v: Record<string, string>): SearchProvider | string => {
      const t = (k: string) => (v[k] ?? "").trim();
      if (!t("name")) return "Enter a name";
      const kind = kindOf(t("kind"));
      if (t("baseUrl") && !/^https?:\/\/\S+$/.test(t("baseUrl"))) return "Base URL must start with http:// or https://";
      if (t("maxResults") && !/^\d+$/.test(t("maxResults"))) return "Results per search: digits only";
      if (SEARCH_KIND_INFO[kind].needsKey && !t("apiKey")) return `${SEARCH_KIND_INFO[kind].label} needs an API key`;
      return {
        id: ex?.id ?? makeId(t("name"), ws.providers.map((x) => x.id)),
        name: t("name"),
        kind,
        baseUrl: t("baseUrl").replace(/\/+$/, ""),
        apiKey: t("apiKey"),
        maxResults: t("maxResults"),
      };
    };
    const back = () => setSub({ n: "sprovs" });
    const save = (v: Record<string, string>) => {
      const p = build(v);
      if (typeof p === "string") return p;
      const providers = ex ? ws.providers.map((x) => (x.id === ex.id ? p : x)) : [...ws.providers, p];
      // the first provider becomes the binding; afterwards the user decides
      const active = ws.active && providers.some((x) => x.id === ws.active) ? ws.active : p.id;
      if (!setRouter({ ...router, webSearch: { ...ws, providers, active } })) return "Could not write router.json";
      notify(true, ex ? `Saved: ${p.name}` : `Search provider added: ${p.name}`);
      back();
    };
    const test = async (v: Record<string, string>) => {
      const p = build(v);
      if (typeof p === "string") return p;
      const hits = await runSearch(p, "claude code", { count: 3 });
      return hits.length ? `OK: ${hits.length} results, first: ${hits[0]!.title || hits[0]!.url}` : "Provider answered, but returned no results";
    };
    const del = () => {
      if (!ex) return;
      const providers = ws.providers.filter((x) => x.id !== ex.id);
      const active = ws.active === ex.id ? (providers[0]?.id ?? "") : ws.active;
      // an enabled hook without a provider would answer every search with an error
      const enabled = ws.enabled && providers.length > 0;
      if (!setRouter({ ...router, webSearch: { enabled, active, providers } })) return "Could not write router.json";
      notify(true, `Deleted: ${ex.name}`);
      back();
    };
    return (
      <Form
        key={sub.id ?? "new"}
        title={ex ? `WebSearch · ${ex.name}  (id: ${ex.id})` : "WebSearch · new search provider"}
        menuKey="sform"
        fields={fields}
        initial={initial}
        onBack={back}
        actions={[
          { label: "✔ Save", run: save },
          { label: "⟳ Test search", run: test },
          ...(ex ? [{ label: "✖ Delete provider", run: del }] : []),
          { label: "← Cancel", run: back },
        ]}
        note="Plain HTTP, no MCP. Claude Code's WebSearch makes a nested request with the Anthropic web_search tool; the router answers it with this provider. SearXNG needs format=json enabled on the instance."
      />
    );
  }

  /* provider form */
  if (sub.n === "form") {
    const ex = sub.id ? router.providers.find((p) => p.id === sub.id) : undefined;
    const pre = sub.preset;
    const initial: Record<string, string> = {
      name: ex?.name ?? (pre && !pre.name.startsWith("Custom") ? pre.name.replace(/ \(local\)$/, "") : ""),
      baseUrl: ex?.baseUrl ?? pre?.baseUrl ?? "",
      apiKey: ex?.apiKey ?? "",
      model: ex?.models.model ?? "",
      sonnet: ex?.models.sonnet ?? pre?.model ?? "",
      opus: ex?.models.opus ?? pre?.model ?? "",
      fable: ex?.models.fable ?? "",
      haiku: ex?.models.haiku ?? pre?.model ?? "",
      maxTokens: ex?.maxTokens ?? pre?.maxTokens ?? "",
    };
    const fields: FieldDef[] = [
      { key: "name", label: "Name" },
      { key: "baseUrl", label: "Base URL (up to /v1)" },
      { key: "apiKey", label: "API key", secret: true },
      { key: "model", label: "Primary model (fallback)" },
      ...ALIASES.map((a) => ({
        key: a.key as string,
        label: `Alias: ${a.name}${a.key === "haiku" ? " (background tasks)" : ""}`,
      })),
      { key: "maxTokens", label: "Max output tokens (cap)" },
    ];

    const save = (v: Record<string, string>) => {
      const t = (k: string) => (v[k] ?? "").trim();
      if (!t("name")) return "Enter a name";
      if (!/^https?:\/\/\S+$/.test(t("baseUrl"))) return "Base URL must start with http:// or https://";
      const models: RouterModels = {
        model: t("model"),
        sonnet: t("sonnet"),
        opus: t("opus"),
        fable: t("fable"),
        haiku: t("haiku"),
      };
      if (t("maxTokens") && !/^\d+$/.test(t("maxTokens"))) return "Max output tokens: digits only";

      const p: RouterProvider = {
        id: ex?.id ?? makeId(t("name"), router.providers.map((x) => x.id)),
        name: t("name"),
        baseUrl: t("baseUrl").replace(/\/+$/, ""),
        apiKey: t("apiKey"),
        maxTokens: t("maxTokens"),
        models,
        contexts: ex?.contexts ?? {},
      };
      const providers = ex
        ? router.providers.map((x) => (x.id === ex.id ? p : x))
        : [...router.providers, p];
      // the first provider is the fallback; afterwards the chosen model decides
      const active = router.active || p.id;
      if (!setRouter({ ...router, providers, active })) return "Could not write router.json";

      // the /model rows of this provider carry its name as the description
      if (ex && ex.name !== p.name) {
        const mp = readPicker(cfg);
        const upd = mp.options.map((o) =>
          o.model.startsWith(`${ex.id},`) ? { ...o, description: p.name } : o,
        );
        commit(writePicker(cfg, upd, mp.replace), "");
      }
      notify(true, ex ? `Saved: ${p.name}` : `Provider added: ${p.name} (id: ${p.id})`);
      setSub({ n: "providers" });
    };

    const del = () => {
      if (!ex) return;
      const left = router.providers.filter((x) => x.id !== ex.id);
      if (router.enabled && left.length === 0) return "Turn the router off before deleting the last provider";
      setRouter({
        ...router,
        providers: left,
        active: router.active === ex.id ? (left[0]?.id ?? "") : router.active,
      });
      // drop this provider's rows from /model
      const mp = readPicker(cfg);
      const kept = mp.options.filter((o) => !o.model.startsWith(`${ex.id},`));
      if (kept.length !== mp.options.length) commit(writePicker(cfg, kept, mp.replace && kept.length > 0), "");
      notify(true, `Deleted: ${ex.name}`);
      setSub({ n: "providers" });
    };

    return (
      <Form
        key={sub.id ?? "new"}
        title={ex ? `Router · ${ex.name}  (id: ${ex.id})` : "Router · new provider"}
        menuKey="rform"
        fields={fields}
        initial={initial}
        onBack={() => setSub({ n: "providers" })}
        actions={[
          { label: "✔ Save", run: save },
          ...(ex ? [{ label: "✖ Delete provider", run: del }] : []),
          { label: "← Cancel", run: () => setSub({ n: "providers" }) },
        ]}
        note="Base URL is the OpenAI-compatible root, e.g. https://api.openai.com/v1. Empty alias = Primary model. Max output tokens caps what Claude Code asks for (DeepSeek chat: 8192). The context window of each model is set in Model list in /model."
      />
    );
  }

  if (sub.n === "log") return <LogScreen onBack={() => setSub({ n: "home" })} />;
  if (sub.n === "tools") {
    return (
      <ToolsScreen
        router={router}
        setRouter={setRouter}
        notify={notify}
        onBack={() => setSub({ n: "home" })}
      />
    );
  }

  /* menus */
  const active = activeOf(router, activeId);
  const back = () =>
    setSub({
      n: sub.n === "presets" ? "providers" : sub.n === "spresets" ? "sprovs" : sub.n === "sprovs" ? "search" : "home",
    });

  const ws = router.webSearch;
  const wsProvider = pickSearchProvider(ws);
  const toggleHook = () => {
    if (!ws.enabled && !wsProvider) return notify(false, "Add a search provider first");
    const enabled = !ws.enabled;
    if (setRouter({ ...router, webSearch: { ...ws, enabled } }))
      notify(true, `WebSearch hook: ${enabled ? `on · ${wsProvider?.name}` : "off"} - applies immediately`);
  };
  const cycleProvider = (d: 1 | -1) => {
    const list = ws.providers;
    if (!list.length) return notify(false, "Add a search provider first");
    const i = Math.max(0, list.findIndex((p) => p.id === wsProvider?.id));
    const next = list[(((i + d) % list.length) + list.length) % list.length]!;
    if (setRouter({ ...router, webSearch: { ...ws, active: next.id } }))
      notify(true, `Search provider: ${next.name}`);
  };
  const testBound = () =>
    run(async () => {
      if (!wsProvider) return notify(false, "Add a search provider first");
      const hits = await runSearch(wsProvider, "claude code", { count: 3 });
      notify(hits.length > 0, hits.length ? `${wsProvider.name}: ${hits.length} results OK` : `${wsProvider.name}: no results`);
    });

  const routerStatus = `${alive === null ? "…" : alive ? "● running" : "○ stopped"} · 127.0.0.1:${router.port}${auto ? " · autostart" : ""}`;
  let title = "Router";
  let items: MenuItem[];
  let note: string | undefined;
  let hint = NAV_HINT;
  let head = chrome + 2;

  if (sub.n === "presets") {
    title = "Add provider - pick a template";
    items = [
      ...PRESETS.map((pr): MenuItem => ({
        label: pr.name,
        value: pr.baseUrl || undefined,
        onSelect: () => setSub({ n: "form", id: null, preset: pr }),
      })),
      { label: "← Back", onSelect: back },
    ];
  } else if (sub.n === "search") {
    title = "WebSearch Hook";
    note =
      "Claude Code's WebSearch asks the Anthropic server to search, which a third-party provider cannot do. " +
      "With the hook on, the router answers that call itself through the bound search provider (HTTP, no MCP). " +
      "Applies immediately. If the Lean preset disabled the WebSearch tool, enable it in Claude Tools.";
    items = [
      {
        label: "WebSearch Hook",
        flag: ws.enabled,
        value: busy ? <Text dimColor>working…</Text> : undefined,
        onSelect: toggleHook,
        onLeft: toggleHook,
        onRight: toggleHook,
      },
      {
        label: "Search provider (bound)",
        value: wsProvider ? <Text>{wsProvider.name}</Text> : <Text dimColor>- none -</Text>,
        onSelect: () => cycleProvider(1),
        onLeft: () => cycleProvider(-1),
        onRight: () => cycleProvider(1),
      },
      { label: "Search providers", value: String(ws.providers.length), onSelect: () => setSub({ n: "sprovs" }) },
      { label: "⟳ Test bound provider", onSelect: testBound },
      { label: "← Back", onSelect: back }, // one level up (Router), not onBack = Main
    ];
    hint = "←/→ change · Enter toggle/open · Esc back";
  } else if (sub.n === "sprovs") {
    title = "Search providers";
    items = [
      ...ws.providers.map((p): MenuItem => ({
        label: `${p.id === wsProvider?.id ? "● " : "  "}${p.name}`,
        value: SEARCH_KIND_INFO[p.kind].label,
        onSelect: () => setSub({ n: "sform", id: p.id }),
      })),
      { label: "+ Add search provider", onSelect: () => setSub({ n: "spresets" }) },
      { label: "← Back", onSelect: back },
    ];
    hint = `● - bound provider (change it in WebSearch Hook) · ${NAV_HINT}`;
  } else if (sub.n === "spresets") {
    title = "Add search provider - pick a kind";
    items = [
      ...SEARCH_KINDS.map((k): MenuItem => ({
        label: SEARCH_KIND_INFO[k].label,
        value: SEARCH_KIND_INFO[k].needsKey ? "API key" : "no key",
        onSelect: () => setSub({ n: "sform", id: null, kind: k }),
      })),
      { label: "← Back", onSelect: back },
    ];
  } else if (sub.n === "providers") {
    title = "Router providers";
    items = [
      ...router.providers.map((p): MenuItem => ({
        label: `${p.id === active?.id ? "● " : "  "}${p.name}`,
        value: p.baseUrl,
        onSelect: () => setSub({ n: "form", id: p.id }),
      })),
      { label: "+ Add provider", onSelect: () => setSub({ n: "presets" }) },
      { label: "← Back", onSelect: () => setSub({ n: "home" }) },
    ];
    hint = `● - provider of the chosen model · ${NAV_HINT}`;
  } else {
    note = ROUTER_NOTE;
    head = chrome + 3; // title + status line + margin
    items = [
      {
        label: "Router",
        flag: router.enabled,
        value: busy ? <Text dimColor>working…</Text> : undefined,
        onSelect: toggle,
        onLeft: toggle,
        onRight: toggle,
      },
      {
        label: "Autostart",
        flag: auto,
        onSelect: toggleAuto,
        onLeft: toggleAuto,
        onRight: toggleAuto,
      },
      {
        label: "Log system prompts",
        flag: router.logSystemPrompts,
        onSelect: toggleSysLog,
        onLeft: toggleSysLog,
        onRight: toggleSysLog,
      },
      {
        label: "Scale usage to context",
        flag: router.scaleUsage,
        onSelect: toggleScale,
        onLeft: toggleScale,
        onRight: toggleScale,
      },
      {
        label: "Claude Tools Enable (BETA)",
        value: router.disabledTools.length ? (
          <Text>{router.disabledTools.length} off</Text>
        ) : (
          <Text dimColor>all on</Text>
        ),
        onSelect: goTools,
      },
      {
        label: "WebSearch Hook",
        value: router.webSearch.enabled ? (
          <Text>Enable · {pickSearchProvider(router.webSearch)?.name ?? "no provider"}</Text>
        ) : (
          <Text dimColor>Disable</Text>
        ),
        onSelect: () => setSub({ n: "search" }),
      },
      {
        label: "Providers",
        value: String(router.providers.length),
        onSelect: () => setSub({ n: "providers" }),
      },
      {
        label: "Port",
        value:
          editPort !== null ? (
            <TextInput
              value={editPort}
              onChange={(x) => setEditPort(x.replace(/\D/g, ""))}
              onSubmit={() => {
                const v = editPort;
                setEditPort(null);
                void applyPort(v);
              }}
            />
          ) : (
            String(router.port)
          ),
        onSelect: () => setEditPort(String(router.port)),
      },
      { label: "Logs", onSelect: () => setSub({ n: "log" }) },
      { label: "← Back", onSelect: onBack },
    ];
    hint = editPort !== null ? `Digits only · ${EDIT_HINT}` : "Enter/←/→ toggle or change · Esc back";
  }

  const { reserved, showNote, showHint } = chromeFor({ rows, columns, head, hint, note });
  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        {title}
      </Text>
      {sub.n === "home" ? <Text dimColor wrap="truncate-end">{routerStatus}</Text> : null}
      <Box marginTop={1}>
        <Menu
          items={items}
          onBack={sub.n === "home" ? onBack : back}
          isActive={editPort === null}
          cursorKey={`router:${sub.n}`}
          reserved={reserved}
        />
      </Box>
      {showNote ? <Hint>{note}</Hint> : null}
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}

/* MARK: app 
*/

type Screen =
  | { name: "main" }
  | { name: "router" }
  | { name: "providers" }
  | { name: "form"; provider: Provider }
  | { name: "picker" }
  | { name: "settings" }
  | { name: "tools" }
  | { name: "view" };

export function App({ initial, routerInitial }: { initial: Json; routerInitial?: RouterConfig }) {
  const { exit } = useApp();
  const [cfg, setCfg] = useState<Json>(initial);
  const [router, setRouterState] = useState<RouterConfig>(() => routerInitial ?? loadRouter());
  const [screen, setScreen] = useState<Screen>({ name: "main" });
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const { rows, columns } = useTerminal();
  const chrome = 3 + (status ? 1 + textRows(status.text, columns) : 0);
  const mainHint = "↑↓ select · →/Enter open · Ctrl+C quit";
  const providersHint = `● - active provider · ${NAV_HINT}`;
  const mainChrome = chromeFor({ rows, columns, head: chrome, hint: mainHint });
  const provChrome = chromeFor({ rows, columns, head: chrome + 2, hint: providersHint });

  const env: Env = cfg.env ?? {};
  const current = detectProvider(env);
  const picker = readPicker(cfg);
  const go = (s: Screen) => setScreen(s);
  const home = () => go({ name: "main" });

  const commit = (next: Json, msg: string): boolean => {
    try {
      // keep the login helper in step with the token (router on/off changes it)
      if (loadRouter().hideLogin) next = withLoginHelper(next, true);
      saveConfig(next);
      setCfg(next);
      setStatus(msg ? { ok: true, text: `✓ ${msg}` } : null);
      return true;
    } catch (e) {
      setStatus({ ok: false, text: `✗ Write error: ${(e as Error).message}` });
      return false;
    }
  };

  const setRouter = (next: RouterConfig): boolean => {
    try {
      saveRouter(next);
      setRouterState(next);
      return true;
    } catch (e) {
      setStatus({ ok: false, text: `✗ Router config write error: ${(e as Error).message}` });
      return false;
    }
  };

  const applyEnv = (changes: Record<string, string | null>, msg: string) =>
    commit(
      withEnv(cfg, (e) => {
        for (const [k, val] of Object.entries(changes)) {
          if (val === null) delete e[k];
          else e[k] = val;
        }
      }),
      msg,
    );

  // models from the current aliases that are not in /model yet
  // (with the router on, aliases live in router providers and are addressed as "id,model")
  const importable: PickerEntry[] = (() => {
    const seen = new Set(picker.options.map((o) => strip1m(o.model)));
    const cands: { name: string; model?: string; from: string }[] = [];
    if (router.enabled) {
      for (const p of router.providers) {
        const m = p.models;
        cands.push({ name: "Primary", model: m.model && `${p.id},${m.model}`, from: p.name });
        for (const a of ALIASES)
          cands.push({ name: a.name, model: m[a.key] && `${p.id},${m[a.key]}`, from: p.name });
      }
    } else {
      cands.push({ name: "Primary", model: env.ANTHROPIC_MODEL, from: current.name });
      for (const a of ALIASES) cands.push({ name: a.name, model: env[a.env], from: current.name });
    }
    const out: PickerEntry[] = [];
    for (const c of cands) {
      if (c.model && !seen.has(c.model)) {
        seen.add(c.model);
        const s = splitModel(c.model, router.providers);
        const ctx = s.provider ? Number(s.provider.contexts[s.id]) : 0;
        out.push({
          model: router.enabled && router.suffix1m ? `${c.model}[1m]` : c.model,
          label: `${c.name} · ${c.from}`,
          description: `${c.from}${ctx > 0 ? ` · ${fmtTokens(ctx)}` : ""}`,
        });
      }
    }
    return out;
  })();

  // (Beta) [1m] on every /model row bound to a router provider
  const toggleSuffix1m = () => {
    const on = !router.suffix1m;
    const mp = readPicker(cfg);
    const rows = mp.options.map((o) => {
      const s = splitModel(o.model, router.providers);
      return s.provider ? { ...o, model: `${s.provider.id},${s.id}${on ? "[1m]" : ""}` } : o;
    });
    if (!setRouter({ ...router, suffix1m: on })) return;
    if (rows.length) commit(writePicker(cfg, rows, mp.replace), "");
    setStatus({
      ok: true,
      text: `✓ 1M suffix (Beta): ${on ? "on" : "off"} - restart Claude Code and pick the model in /model again`,
    });
  };

  const toggleHideLogin = () => {
    const on = !router.hideLogin;
    if (!setRouter({ ...router, hideLogin: on })) return;
    commit(
      withLoginHelper(cfg, on),
      on ? "'Not logged in' notice hidden - restart Claude Code" : "Login helper removed - restart Claude Code",
    );
  };

  const setMaxContext = (text: string) => {
    const n = Number(text);
    if (text && n < 1024) {
      setStatus({ ok: false, text: "✗ Max context must be at least 1024 tokens" });
      return;
    }
    if (setRouter({ ...router, maxContext: text ? n : 0 }))
      setStatus({
        ok: true,
        text: text
          ? `✓ Max context: ${n} tokens for every model${router.scaleUsage ? "" : " (needs «Scale usage» in Router)"}`
          : "✓ Max context: no cap",
      });
  };

  let body: ReactNode;

  if (screen.name === "main") {
    body = (
      <>
        <Menu
          cursorKey="main"
          reserved={mainChrome.reserved}
          items={[
            {
              label: "Router",
              value: router.enabled
                ? `● on · ${activeOf(router)?.name ?? "no provider"}`
                : "off",
              onSelect: () => go({ name: "router" }),
            },
            { label: "Direct Provider", value: router.enabled ? "via Router" : current.name, onSelect: () => go({ name: "providers" }) },
            { label: "Models (/models)", value: `${picker.options.length} items`, onSelect: () => go({ name: "picker" }) },
            { label: "Settings (for claude)", onSelect: () => go({ name: "settings" }) },
            { label: "Show current config", onSelect: () => go({ name: "view" }) },
          ]}
        />
        {mainChrome.showHint ? <Hint>{mainHint}</Hint> : null}
      </>
    );
  } else if (screen.name === "providers") {
    body = (
      <>
        <Text bold wrap="truncate-end">
          Select a provider
        </Text>
        <Box marginTop={1}>
          <Menu
            onBack={home}
            cursorKey="providers"
            reserved={provChrome.reserved}
            items={[
              ...PROVIDERS.map((p): MenuItem => ({
                label: `${p.id === current.id ? "● " : "  "}${p.name}`,
                value: p.baseUrl || undefined,
                onSelect: () => go({ name: "form", provider: p }),
              })),
              { label: "← Back", onSelect: home },
            ]}
          />
        </Box>
        {provChrome.showHint ? <Hint>{providersHint}</Hint> : null}
      </>
    );
  } else if (screen.name === "form") {
    const p = screen.provider;
    const isCurrent = current.id === p.id;
    const preset: FormValues = { baseUrl: p.baseUrl, apiKey: "", ...p.models };
    body = (
      <ProviderForm
        provider={p}
        initial={isCurrent ? { ...readForm(env), baseUrl: env.ANTHROPIC_BASE_URL ?? p.baseUrl } : preset}
        onCancel={() => go({ name: "providers" })}
        onSave={(v) => {
          if (router.enabled) {
            setStatus({ ok: false, text: "✗ Router is on and owns ANTHROPIC_BASE_URL - turn it off first" });
            home();
            return;
          }
          const reset =
            p.kind === "official" && !v.model && !v.sonnet && !v.opus && !v.fable && !v.haiku;
          commit(
            applyProvider(cfg, p, v),
            reset ? "Back to the official Anthropic API" : `Provider: ${p.name}`,
          );
          home();
        }}
      />
    );
  } else if (screen.name === "picker") {
    body = (
      <PickerScreen
        options={picker.options}
        replace={picker.replace}
        importable={importable}
        restricted={Array.isArray(cfg.availableModels)}
        router={router}
        setRouter={setRouter}
        bind={router.enabled}
        currentName={current.name}
        save={(options, replace, msg) => commit(writePicker(cfg, options, replace), msg)}
        notify={(ok, text) => setStatus({ ok, text: `${ok ? "✓" : "✗"} ${text}` })}
        onBack={home}
      />
    );
  } else if (screen.name === "router") {
    body = (
      <RouterScreen
        router={router}
        setRouter={setRouter}
        cfg={cfg}
        commit={commit}
        notify={(ok, text) => setStatus({ ok, text: `${ok ? "✓" : "✗"} ${text}` })}
        onBack={home}
      />
    );
  } else if (screen.name === "settings") {
    body = (
      <Settings
        env={env}
        apply={applyEnv}
        router={router}
        onMaxContext={setMaxContext}
        onHideLogin={toggleHideLogin}
        onSuffix1m={toggleSuffix1m}
        onBack={home}
      />
    );
  } else if (screen.name === "tools") {
    body = (
      <ToolsScreen
        router={router}
        setRouter={setRouter}
        notify={(ok, text) => setStatus({ ok, text: `${ok ? "✓" : "✗"} ${text}` })}
        onBack={() => go({ name: "settings" })}
      />
    );
  } else {
    body = <ViewScreen cfg={cfg} onBack={home} />;
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text bold>Claude Code Configurator · v{APP_VERSION}</Text>
      <Text dimColor wrap="truncate-start">
        {CONFIG_PATH}
      </Text>
      <Box marginTop={1} flexDirection="column">
        <ChromeContext.Provider value={chrome}>{body}</ChromeContext.Provider>
      </Box>
      {status && (
        <Box marginTop={1}>
          <Text bold>{status.text}</Text>
        </Box>
      )}
    </Box>
  );
}