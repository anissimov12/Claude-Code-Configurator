#!/usr/bin/env bun
import { useState, type ReactNode } from "react";
import { render, Box, Text, useApp, useInput } from "ink";
import TextInput from "ink-text-input";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";

/* MARK: cfg file
*/

type Json = Record<string, any>;
type Env = Record<string, string>;

// Another file: claude-config --file <path>
const argv = process.argv.slice(2);
const fileIdx = argv.indexOf("--file");
const CONFIG_PATH =
  fileIdx >= 0 && argv[fileIdx + 1]
    ? resolve(argv[fileIdx + 1]!.replace(/^~/, homedir()))
    : join(homedir(), ".claude", "settings.json");

function loadConfig(): Json {
  if (!existsSync(CONFIG_PATH)) return {};
  const raw = readFileSync(CONFIG_PATH, "utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

function saveConfig(cfg: Json) {
  mkdirSync(dirname(CONFIG_PATH), { recursive: true });
  if (existsSync(CONFIG_PATH)) copyFileSync(CONFIG_PATH, CONFIG_PATH + ".bak");
  const tmp = CONFIG_PATH + ".tmp";
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n");
  renameSync(tmp, CONFIG_PATH);
}

function withEnv(cfg: Json, fn: (env: Env) => void): Json {
  const next: Json = structuredClone(cfg);
  const env: Env = { ...(next.env ?? {}) };
  fn(env);
  if (Object.keys(env).length) next.env = env;
  else delete next.env;
  return next;
}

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
    // ANTHROPIC_SMALL_FAST_MODEL — the deprecated ancestor of HAIKU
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
    env.ANTHROPIC_AUTH_TOKEN = v.apiKey.trim();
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

function cleanEntry(v: Record<string, string>): PickerEntry {
  const e: PickerEntry = { model: v.model!.trim() };
  if (v.label?.trim()) e.label = v.label.trim();
  if (v.description?.trim()) e.description = v.description.trim();
  return e;
}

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
  value?: ReactNode;
  onSelect: () => void;
  onLeft?: () => void;
  onRight?: () => void;
}

/** Arrow-key menu: ↑↓ select, → / Enter act, ← / Esc back. */
function Menu({
  items,
  onBack,
  isActive = true,
}: {
  items: MenuItem[];
  onBack?: () => void;
  isActive?: boolean;
}) {
  const [cursor, setCursor] = useState(0);

  useInput(
    (_, key) => {
      const it = items[cursor];
      if (key.upArrow) setCursor((c) => (c - 1 + items.length) % items.length);
      else if (key.downArrow) setCursor((c) => (c + 1) % items.length);
      else if (key.return) it?.onSelect();
      else if (key.rightArrow) (it?.onRight ?? it?.onSelect)?.();
      else if (key.leftArrow) (it?.onLeft ?? onBack)?.();
      else if (key.escape) onBack?.();
    },
    { isActive },
  );

  return (
    <Box flexDirection="column">
      {items.map((it, i) => {
        const sel = i === cursor;
        return (
          <Box key={i}>
            <Text bold={sel}>{sel ? "❯ " : "  "}</Text>
            <Box width={40}>
              <Text bold={sel}>{it.label}</Text>
            </Box>
            {it.value !== undefined &&
              (typeof it.value === "string" ? <Text dimColor>{it.value}</Text> : it.value)}
          </Box>
        );
      })}
    </Box>
  );
}

const Hint = ({ children }: { children: ReactNode }) => (
  <Box marginTop={1}>
    <Text dimColor>{children}</Text>
  </Box>
);

const Flag = ({ on }: { on: boolean }) => (
  <Text bold={on} dimColor={!on}>{on ? "[x]" : "[ ]"}</Text>
);

const NAV_HINT = "↑↓ select · →/Enter open · ←/Esc back";
const EDIT_HINT = "Enter — confirm · Esc — cancel";

/* MARK: generic form 
*/

interface FieldDef {
  key: string;
  label: string;
  secret?: boolean;
}
interface FormAction {
  label: string;
  /** Return a string — that is the error text, shown under the form. */
  run: (v: Record<string, string>) => string | void;
}

function Form({
  title,
  fields,
  initial,
  actions,
  onBack,
  note,
}: {
  title: string;
  fields: FieldDef[];
  initial: Record<string, string>;
  actions: FormAction[];
  onBack: () => void;
  note?: string;
}) {
  const [v, setV] = useState<Record<string, string>>(initial);
  const [editing, setEditing] = useState<string | null>(null);
  const [backup, setBackup] = useState("");
  const [error, setError] = useState("");

  useInput(
    (_, key) => {
      if (key.escape && editing) {
        setV((p) => ({ ...p, [editing]: backup }));
        setEditing(null);
      }
    },
    { isActive: editing !== null },
  );

  const items: MenuItem[] = [
    ...fields.map(
      (f): MenuItem => ({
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
            <Text dimColor>— not set —</Text>
          ),
        onSelect: () => {
          setBackup(v[f.key] ?? "");
          setEditing(f.key);
          setError("");
        },
      }),
    ),
    ...actions.map(
      (a): MenuItem => ({
        label: a.label,
        onSelect: () => {
          const r = a.run(v);
          setError(typeof r === "string" ? r : "");
        },
      }),
    ),
  ];

  return (
    <Box flexDirection="column">
      <Text bold>{title}</Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} isActive={editing === null} />
      </Box>
      {error ? <Text bold>✗ {error}</Text> : null}
      {note ? <Hint>{note}</Hint> : null}
      <Hint>{editing ? EDIT_HINT : NAV_HINT}</Hint>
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
      if (!f.apiKey.trim()) return "Enter an API key";
    }
    onSave(f);
  };

  return (
    <Form
      title={provider.name}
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
          : "An empty alias stays built-in (claude-*), and a third-party server may not know that ID — set Sonnet/Opus/Haiku."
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
  save,
  notify,
  onBack,
}: {
  options: PickerEntry[];
  replace: boolean;
  importable: PickerEntry[];
  restricted: boolean;
  save: (options: PickerEntry[], replace: boolean, msg: string) => void;
  notify: (ok: boolean, text: string) => void;
  onBack: () => void;
}) {
  const [edit, setEdit] = useState<{ index: number | null } | null>(null);

  if (edit) {
    const idx = edit.index;
    const cur = idx === null ? undefined : options[idx];
    const close = () => setEdit(null);

    const move = (d: -1 | 1) => {
      if (idx === null) return;
      const j = idx + d;
      if (j < 0 || j >= options.length) return "No further to move";
      const next = [...options];
      [next[idx], next[j]] = [next[j]!, next[idx]!];
      save(next, replace, "Order changed");
      close();
    };

    const actions: FormAction[] = [
      {
        label: "✔ Save",
        run: (v) => {
          if (!v.model?.trim()) return "Specify model (a model ID or an alias)";
          const next = [...options];
          if (idx === null) next.push(cleanEntry(v));
          else next[idx] = cleanEntry(v);
          save(next, replace, idx === null ? "Model added to /model" : "Row updated");
          close();
        },
      },
      ...(idx !== null
        ? [
            { label: "↑ Up", run: () => move(-1) },
            { label: "↓ Down", run: () => move(1) },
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

    return (
      <Form
        key={idx ?? "new"}
        title={idx === null ? "New model in /model" : "Row in /model"}
        fields={[
          { key: "model", label: "Model ID / alias" },
          { key: "label", label: "Name in the list (label)" },
          { key: "description", label: "Description (optional)" },
        ]}
        initial={{
          model: cur?.model ?? "",
          label: cur?.label ?? "",
          description: cur?.description ?? "",
        }}
        onBack={close}
        actions={actions}
        note="label only changes the caption — whatever is in Model ID is what runs."
      />
    );
  }

  const toggleReplace = () => {
    if (options.length === 0) return notify(false, "Add at least one model first");
    // the flag itself shows the new state — no notification needed
    save(options, !replace, "");
  };

  const items: MenuItem[] = [
    {
      label: "Hide built-in list",
      value: <Flag on={replace} />,
      onSelect: toggleReplace,
      onLeft: toggleReplace,
      onRight: toggleReplace,
    },
    ...options.map(
      (o, i): MenuItem => ({
        label: `${i + 1}. ${o.label || o.model}`,
        value: o.label ? o.model : undefined,
        onSelect: () => setEdit({ index: i }),
      }),
    ),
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

  return (
    <Box flexDirection="column">
      <Text bold>Model list in /model</Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} />
      </Box>
      {restricted && (
        <Text dimColor>! The config has availableModels — it may hide rows from this list.</Text>
      )}
      <Hint>
        Order = order in /model (requires Claude Code ≥ 2.1.243). Read only from user/managed
        settings, not from project/local. Applies on the next claude launch.
      </Hint>
      <Hint>{NAV_HINT}</Hint>
    </Box>
  );
}

/* MARK: scr: settings
*/

function Settings({
  env,
  apply,
  onBack,
}: {
  env: Env;
  apply: (changes: Record<string, string | null>, msg: string) => void;
  onBack: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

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
      value: <Flag on={allPrivate} />,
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
      return { label: s.label, value: <Flag on={on} />, onSelect: toggle, onLeft: toggle, onRight: toggle };
    }),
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
      <Text bold>Settings</Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} isActive={editing === null} />
      </Box>
      <Hint>
        {editing
          ? "Digits only · empty = default · " + EDIT_HINT
          : "↑↓ select · ←/→/Enter toggle · Enter on a number — edit · Esc back"}
      </Hint>
    </Box>
  );
}

/* MARK: scr: read-only view 
*/

function ViewScreen({ cfg, onBack }: { cfg: Json; onBack: () => void }) {
  useInput(() => onBack());
  const env: Env = cfg.env ?? {};
  const keys = Object.keys(env);
  const picker = readPicker(cfg);
  return (
    <Box flexDirection="column">
      <Text bold>env in {CONFIG_PATH}</Text>
      <Box marginTop={1} flexDirection="column">
        {keys.length === 0 && <Text dimColor>(empty)</Text>}
        {keys.map((k) => (
          <Text key={k}>
            <Text bold>{k}</Text>=
            {/TOKEN|KEY/.test(k) && env[k] ? maskSecret(String(env[k])) : JSON.stringify(env[k])}
          </Text>
        ))}
      </Box>
      <Box marginTop={1} flexDirection="column">
        <Text bold>modelPicker</Text>
        {picker.options.length === 0 ? (
          <Text dimColor>(not set)</Text>
        ) : (
          <>
            <Text>replaceBuiltInOptions = {String(picker.replace)}</Text>
            {picker.options.map((o, i) => (
              <Text key={i}>
                {i + 1}. {o.model}
                {o.label ? <Text dimColor> — {o.label}</Text> : null}
              </Text>
            ))}
          </>
        )}
      </Box>
      <Hint>Any key — back</Hint>
    </Box>
  );
}

/* MARK: app 
*/

type Screen =
  | { name: "main" }
  | { name: "providers" }
  | { name: "form"; provider: Provider }
  | { name: "picker" }
  | { name: "settings" }
  | { name: "view" };

function App({ initial }: { initial: Json }) {
  const { exit } = useApp();
  const [cfg, setCfg] = useState<Json>(initial);
  const [screen, setScreen] = useState<Screen>({ name: "main" });
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const env: Env = cfg.env ?? {};
  const current = detectProvider(env);
  const picker = readPicker(cfg);
  const go = (s: Screen) => setScreen(s);
  const home = () => go({ name: "main" });

  const commit = (next: Json, msg: string) => {
    try {
      saveConfig(next);
      setCfg(next);
      setStatus(msg ? { ok: true, text: `✓ ${msg}` } : null);
    } catch (e) {
      setStatus({ ok: false, text: `✗ Write error: ${(e as Error).message}` });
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
  const importable: PickerEntry[] = (() => {
    const seen = new Set(picker.options.map((o) => o.model));
    const src: [string, string | undefined][] = [
      ["Primary", env.ANTHROPIC_MODEL],
      ...ALIASES.map((a): [string, string | undefined] => [a.name, env[a.env]]),
    ];
    const out: PickerEntry[] = [];
    for (const [name, model] of src) {
      if (model && !seen.has(model)) {
        seen.add(model);
        out.push({ model, label: `${name} · ${current.name}` });
      }
    }
    return out;
  })();

  let body: ReactNode;

  if (screen.name === "main") {
    body = (
      <>
        <Menu
          items={[
            { label: "Provider and model aliases", value: current.name, onSelect: () => go({ name: "providers" }) },
            { label: "Model list in /model", value: `${picker.options.length} items`, onSelect: () => go({ name: "picker" }) },
            { label: "Settings", onSelect: () => go({ name: "settings" }) },
            { label: "Show current config", onSelect: () => go({ name: "view" }) },
            { label: "Quit", onSelect: exit },
          ]}
        />
        <Hint>↑↓ select · →/Enter open · Ctrl+C quit</Hint>
      </>
    );
  } else if (screen.name === "providers") {
    body = (
      <>
        <Text bold>Select a provider</Text>
        <Box marginTop={1}>
          <Menu
            onBack={home}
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
        <Hint>● — active provider · {NAV_HINT}</Hint>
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
        save={(options, replace, msg) => commit(writePicker(cfg, options, replace), msg)}
        notify={(ok, text) => setStatus({ ok, text: `${ok ? "✓" : "✗"} ${text}` })}
        onBack={home}
      />
    );
  } else if (screen.name === "settings") {
    body = <Settings env={env} apply={applyEnv} onBack={home} />;
  } else {
    body = <ViewScreen cfg={cfg} onBack={home} />;
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text bold>Claude Code · configurator</Text>
      <Text dimColor>{CONFIG_PATH}</Text>
      <Box marginTop={1} flexDirection="column">{body}</Box>
      {status && (
        <Box marginTop={1}>
          <Text bold>{status.text}</Text>
        </Box>
      )}
    </Box>
  );
}

/* MARK: entry point
*/

let initial: Json = {};
try {
  initial = loadConfig();
} catch (e) {
  console.error(
    `Failed to parse ${CONFIG_PATH}: ${(e as Error).message}\n` +
      "Fix the file by hand — the app will not overwrite anything.",
  );
  process.exit(1);
}

if (!process.stdin.isTTY) {
  console.error("An interactive terminal (TTY) is required.");
  process.exit(1);
}

process.stdout.write("\x1b[2J\x1b[3J\x1b[H");

render(<App initial={initial} />);
