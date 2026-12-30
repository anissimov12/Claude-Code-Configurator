/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/router.tsx (the router: on/off, providers, port, WebSearch, log) */

import { useEffect, useState } from "react";
import { Box, Text, useInput } from "ink";
import TextInput from "ink-text-input";
import type { Json } from "../../config";
import {
  autostartInstalled,
  isWin,
  installAutostart,
  makeId,
  pickSearchProvider,
  readActiveId,
  readLog,
  removeAutostart,
  routerHealth,
  startTrayOfRunningRouter,
  runSearch,
  SEARCH_KIND_INFO,
  SEARCH_KINDS,
  startRouter,
  stopRouter,
  type RouterConfig,
  type RouterModels,
  type RouterProvider,
  type SearchKind,
  type SearchProvider,
} from "../../router";
import { readPicker, writePicker } from "../data/picker";
import { routerEnvOff, routerEnvOn, activeOf } from "../data/router";
import { claudeLogin } from "../data/subscription";
import { ALIASES } from "../data/providers";
import { spSummary } from "../data/sp";
import { Form, type FieldDef } from "../ui/form";
import { EDIT_HINT, Hint, Menu, NAV_HINT, type MenuItem } from "../ui/menu";
import { chromeFor, useChrome, useTerminal } from "../ui/terminal";
import { DesktopScreen } from "./desktop";
import { EffortScreen } from "./effort";
import { SystemPromptScreen } from "./sp";
import { ToolsScreen } from "./tools";

interface Preset {
  name: string;
  baseUrl: string;
  model?: string;
  maxTokens?: string;
  /** house rules of the provider (see router/network/upstream.ts) */
  kind?: RouterProvider["kind"];
  /** per-alias defaults */
  aliases?: { sonnet?: string; opus?: string; haiku?: string };
  note?: string;
}

// any OpenAI-compatible endpoint works; these only save typing
const PRESETS: Preset[] = [
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
  { name: "Groq", baseUrl: "https://api.groq.com/openai/v1" },
  { name: "Together", baseUrl: "https://api.together.xyz/v1" },
  { name: "Mistral", baseUrl: "https://api.mistral.ai/v1" },
  { name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
  {
    name: "OpenCode Go",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    kind: "opencode-go",
    note: "OpenCode Go subscription key. A stable per-conversation session ID is required; ccfg preserves incoming session headers and body session fields and rejects requests without one. Free (anonymous) models are OpenCode-app-only.",
  },
  { name: "Ollama (local)", baseUrl: "http://localhost:11434/v1" },
  { name: "LM Studio (local)", baseUrl: "http://localhost:1234/v1" },
  { name: "Custom (OpenAI-compatible)", baseUrl: "" },
];

type RSub =
  | { n: "home" }
  | { n: "features" }
  | { n: "providers" }
  | { n: "presets" }
  | { n: "form"; id: string | null; preset?: Preset }
  | { n: "log" }
  | { n: "sp" }
  | { n: "tools" }
  | { n: "desktop" }
  | { n: "effort" }
  | { n: "search" }
  | { n: "sprovs" }
  | { n: "spresets" }
  | { n: "sform"; id: string | null; kind?: SearchKind };

const ROUTER_NOTE =
  "Claude Code -> router (127.0.0.1) -> your OpenAI-compatible provider, translated live. " +
  "The active provider is the one the chosen model is bound to (pick it in /model; set the binding in Model list). " +
  "Scale usage: Claude Code sees token usage relative to each model's real context window, so its meter and auto-compact follow the model. " +
  "Claude via subscription: Claude models (sonnet/opus/haiku/claude-...) go to Anthropic on your own login, untouched; only provider,model rows use the router's providers. " +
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

export function RouterScreen({
  router,
  setRouter,
  cfg,
  commit,
  notify,
  onBack,
  entry,
  onNext,
  onEscape,
  passthrough,
}: {
  router: RouterConfig;
  setRouter: (next: RouterConfig) => boolean;
  cfg: Json;
  commit: (next: Json, msg: string) => boolean;
  notify: (ok: boolean, text: string) => void;
  onBack: () => void;
  /** Welcome setup: the screen opens on this list instead of the Router home, and every
   *  sub-screen returns to it; leaving it calls onBack (the previous setup step) */
  entry?: "providers" | "features";
  /** Welcome setup: a "→ Next" row on the entry list */
  onNext?: () => void;
  /** Welcome setup: Esc on the entry list (← stays onBack) */
  onEscape?: () => void;
  /** Welcome setup: the mode picked at its start - true = Claude + Router (mixed), false = Router only;
   *  the provider step's Next turns the router on in that mode */
  passthrough?: boolean;
}) {
  const root = entry ?? "home";
  const rootSub = { n: root } as RSub;
  // the first provider of the setup: straight to the templates, the empty list says nothing
  const [sub, setSub] = useState<RSub>(() =>
    entry === "providers" && !router.providers.length ? { n: "presets" } : rootSub,
  );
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

  /** `extra`: router.json fields to switch together with the router (the setup's mixed mode) */
  const turnOn = (extra: Partial<RouterConfig> = {}) =>
    run(async () => {
      if (!router.providers.length) return notify(false, "Add a provider first");
      if (!router.providers.some((p) => p.id === router.active)) return notify(false, "Add a provider first");
      notify(true, "Starting router…");
      const on: RouterConfig = { ...router, ...extra, enabled: true };
      const env = routerEnvOn(cfg, on);
      on.backup = env.backup;
      // env.backupHelper is the settings.json helper token, or the one captured earlier - never empty-overwrite
      on.backupHelper = env.backupHelper || undefined;
      if (!setRouter(on)) return; // router.json must exist before the process reads it
      if (!commit(env.cfg, "")) {
        setRouter(router); // roll back: settings.json was not touched
        return;
      }
      /* Router on no longer installs the startup entry by itself - the Autostart row decides it.
       * "was installed before" = the user turned the row on, or the registry entry already
       * exists (a choice made through an older build): it stays, re-written for this build's
       * command; an absent entry stays absent, the router still comes up as a hidden process */
      const decided = router.autostart ?? autostartInstalled();
      if (decided) installAutostart();
      const ok = await startRouter(on);
      setAuto(autostartInstalled());
      notify(ok, ok ? "Router on" : "Router did not start: see the log");
    });

  const turnOff = () =>
    run(async () => {
      notify(true, "Stopping router…");
      if (!commit(routerEnvOff(cfg, router), "")) return; // settings first: never leave Claude Code on a dead port
      /* remember the Autostart choice (an existing entry counts as "he wanted it"), then drop
       * the entry - turning the router back on brings it back for the one who kept it on */
      const decided = router.autostart ?? autostartInstalled();
      setRouter({ ...router, enabled: false, backup: undefined, backupHelper: undefined, autostart: decided });
      await stopRouter(router);
      removeAutostart();
      setAuto(false);
      notify(true, "Router off - previous provider settings restored");
    });

  const toggle = () => (router.enabled ? turnOff() : turnOn());

  // macOS keeps the login in the Keychain, which claudeLogin() cannot read: do not block there
  const noLogin = () => {
    if (process.platform === "darwin" || claudeLogin()) return false;
    notify(false, "No Claude subscription login found - run `claude`, sign in with Pro/Max, then try again");
    return true;
  };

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
      next.backupHelper = env.backupHelper || next.backupHelper; // settings.json keeps its single key path
      if (!setRouter(next) || !commit(env.cfg, "")) return;
      if (next.autostart ?? autostartInstalled()) installAutostart(); // the launcher must carry the new port
      const ok = await startRouter(next);
      setAuto(autostartInstalled());
      notify(ok, ok ? `Port: ${port} - restart Claude Code` : "Router did not start: see the log");
    });

  const toggleAuto = () =>
    run(async () => {
      if (auto) {
        removeAutostart();
        setAuto(false);
        setRouter({ ...router, autostart: false }); // his decision, stored so Router on respects it
        notify(true, `Autostart: off - removed from ${isWin ? "Windows startup" : "the desktop autostart"}`);
      } else {
        setRouter({ ...router, autostart: true }); // his decision, Router on/off will respect it
        const ok = installAutostart();
        setAuto(autostartInstalled());
        notify(ok, ok ? `Autostart: on - router starts hidden with ${isWin ? "Windows" : "your desktop session"}` : "Autostart: could not write the startup entry");
      }
    });

  /* Mixed mode: Claude models ride the user's own subscription through the router, `provider,model`
   * rows still go to the providers. Needs the Claude login; while the router is on, settings.json is
   * rewritten at once (no key of ours any more, only the router header), so Claude Code restarts. */
  const togglePassthrough = () =>
    run(async () => {
      const on = !router.claudePassthrough;
      if (on && noLogin()) return;
      const next: RouterConfig = { ...router, claudePassthrough: on };
      if (!router.enabled) {
        if (setRouter(next)) notify(true, `Claude via subscription: ${on ? "on" : "off"} - applies when the router is on`);
        return;
      }
      const env = routerEnvOn(cfg, next);
      next.backupHelper = env.backupHelper || next.backupHelper;
      if (!setRouter(next)) return; // router.json first: commit() reads it for the key path
      if (!commit(env.cfg, "")) {
        setRouter(router);
        return;
      }
      notify(true, `Claude via subscription: ${on ? "on" : "off"} - restart Claude Code`);
    });

  /* Windows: the icon of the running router in the notification area. The icon watches router.json,
   * so off applies within a second; on starts one at once when the router is already running
   * (otherwise it appears with the router) */
  const toggleTray = () => {
    const next: RouterConfig = { ...router, tray: !router.tray };
    if (!setRouter(next)) return;
    if (!next.tray) return notify(true, "Tray icon: off - it leaves within a second");
    const shown = alive ? startTrayOfRunningRouter(next) : false;
    notify(true, shown ? "Tray icon: on" : "Tray icon: on - it appears when the router starts");
  };

  const toggleScale = () => {
    const scaleUsage = !router.scaleUsage;
    if (setRouter({ ...router, scaleUsage }))
      notify(true, `Scale usage to context window: ${scaleUsage ? "on" : "off"} - applies immediately`);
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
      sonnet: ex?.models.sonnet ?? pre?.aliases?.sonnet ?? pre?.model ?? "",
      opus: ex?.models.opus ?? pre?.aliases?.opus ?? pre?.model ?? "",
      fable: ex?.models.fable ?? "",
      haiku: ex?.models.haiku ?? pre?.aliases?.haiku ?? pre?.model ?? "",
      maxTokens: ex?.maxTokens ?? pre?.maxTokens ?? "",
    };
    const fields: FieldDef[] = [
      { key: "name", label: "Name" },
      { key: "baseUrl", label: "Base URL (up to /v1)" },
      { key: "apiKey", label: "API key", secret: true },
      { key: "model", label: "Primary model (fallback)" },
      ...ALIASES.map((a) => ({
        key: a.key as string,
        label: `Alias: ${a.name}`,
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
        kind: ex ? ex.kind : pre?.kind,
        models,
        contexts: ex?.contexts ?? {},
        sampling: ex?.sampling,
        efforts: ex?.efforts,
        thinking: ex?.thinking,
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
        note={(ex?.kind === "opencode-go" ? "OpenCode Go: " + (pre?.note ?? "OpenCode Go requires a stable session ID; ccfg preserves incoming session headers and body session fields. ") + " " : pre?.note ? pre.note + " " : "") + "Base URL is the OpenAI-compatible root, e.g. https://api.openai.com/v1. Empty alias = Primary model. Max output tokens caps what Claude Code asks for (DeepSeek chat: 8192). The context window of each model is set in Model list in /model."}
      />
    );
  }

  if (sub.n === "log") return <LogScreen onBack={() => setSub(rootSub)} />;
  if (sub.n === "sp") {
    // the screen re-reads router.json itself: the router process writes the recorded prompt there
    return <SystemPromptScreen setRouter={setRouter} notify={notify} onBack={() => setSub(rootSub)} />;
  }
  if (sub.n === "tools") {
    return (
      <ToolsScreen
        router={router}
        setRouter={setRouter}
        cfg={cfg}
        commit={commit}
        notify={notify}
        onBack={() => setSub(rootSub)}
      />
    );
  }
  if (sub.n === "effort") {
    return <EffortScreen router={router} cfg={cfg} setRouter={setRouter} notify={notify} onBack={() => setSub(rootSub)} />;
  }
  if (sub.n === "desktop") {
    return (
      <DesktopScreen
        router={router}
        setRouter={setRouter}
        notify={notify}
        editPort={editPort}
        setEditPort={setEditPort}
        applyPort={applyPort}
        onBack={() => setSub(rootSub)}
      />
    );
  }

  /* menus */
  const active = activeOf(router, activeId);
  // one level up; the root list (Router home, or the setup's entry list) leaves the screen
  const back = () => {
    if (sub.n === root) return onBack();
    setSub(
      sub.n === "presets" ? { n: "providers" } : sub.n === "spresets" ? { n: "sprovs" } : sub.n === "sprovs" ? { n: "search" } : rootSub,
    );
  };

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

  /* rows shared by the Router home and the Welcome setup's feature list (which shows no badges) */
  const passthroughRow = (badge: boolean): MenuItem => ({
    label: "Claude via subscription",
    flag: router.claudePassthrough,
    value: <Text dimColor>{router.claudePassthrough ? "Claude models use your login" : "all models go to providers"}</Text>,
    onSelect: togglePassthrough,
    onLeft: togglePassthrough,
    onRight: togglePassthrough,
  });
  const spRow = (badge: boolean): MenuItem => ({
    label: "System Prompt Replacer",
    badge: badge ? "(NEW)" : undefined,
    value: <Text dimColor>{spSummary(router)}</Text>,
    onSelect: () => setSub({ n: "sp" }),
  });
  const toolsRow = (badge: boolean): MenuItem => ({
    label: "Claude Tools Hooker",
    value: router.disabledTools.length ? <Text>{router.disabledTools.length} off</Text> : <Text dimColor>all on</Text>,
    onSelect: goTools,
  });
  const searchRow: MenuItem = {
    label: "WebSearch Hook",
    value: router.webSearch.enabled ? (
      <Text>Enable · {pickSearchProvider(router.webSearch)?.name ?? "no provider"}</Text>
    ) : (
      <Text dimColor>Disable</Text>
    ),
    onSelect: () => setSub({ n: "search" }),
  };
  const portRow: MenuItem = {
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
  };
  const nextRow = (go: () => void): MenuItem => ({ label: "→ Next", onSelect: go, onRight: go });
  // the setup's provider step: Next needs a provider, and it is what turns the router on
  const providersNext = () => {
    if (!router.providers.length) return notify(false, "Add a provider first (or go back and skip the Router)");
    const want = passthrough ?? router.claudePassthrough;
    if (want && !router.claudePassthrough && noLogin()) return;
    if (!router.enabled) return void turnOn({ claudePassthrough: want }).then(() => onNext?.());
    if (want !== router.claudePassthrough) return void togglePassthrough().then(() => onNext?.());
    onNext?.();
  };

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
      ...(onNext ? [nextRow(providersNext)] : []),
      { label: "← Back", onSelect: back },
    ];
    hint = `● - provider of the chosen model · ${NAV_HINT}`;
    if (entry === "providers") {
      title = "Connect a provider";
      hint = `● - provider of the chosen model · ${NAV_HINT.replace("←/Esc back", "← previous step · Esc leave the setup")}`;
      note =
        "Claude Code talks to the router (127.0.0.1), the router talks to this OpenAI-compatible provider. " +
        "Add one now (more any time in Router -> Providers); Next turns the router on" +
        (passthrough
          ? " in mixed mode: Claude models (sonnet/opus/haiku) stay on your subscription, provider,model rows go here."
          : ".");
    }
  } else if (sub.n === "features") {
    title = "Router features";
    note = "All optional and off by default. Every one of them stays in the Router menu, to change later.";
    items = [
      passthroughRow(false),
      spRow(false),
      toolsRow(false),
      searchRow,
      portRow,
      ...(onNext ? [nextRow(onNext)] : []),
      { label: "← Back", onSelect: back },
    ];
    hint = editPort !== null ? `Digits only · ${EDIT_HINT}` : "Enter/←/→ toggle or open · Esc leave the setup";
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
      ...(isWin
        ? [
            {
              label: "Tray icon",
              flag: router.tray,
              onSelect: toggleTray,
              onLeft: toggleTray,
              onRight: toggleTray,
            },
          ]
        : []),
      {
        label: "Scale usage to context",
        flag: router.scaleUsage,
        onSelect: toggleScale,
        onLeft: toggleScale,
        onRight: toggleScale,
      },
      passthroughRow(true),
      toolsRow(true),
      spRow(true),
      ...(router.ui.hideDesktop
        ? []
        : [
            {
              label: "Claude Desktop Router",
              badge: "(BETA)",
              value: router.desktop.enabled ? (
                <Text>Enable · {router.desktop.aliases.length} models</Text>
              ) : (
                <Text dimColor>Disable</Text>
              ),
              onSelect: () => setSub({ n: "desktop" }),
            } as MenuItem,
          ]),
      {
        label: "Reasoning Effort",
        badge: "(NEW)",
        value: router.effortRouting ? (
          <Text>Enable · {router.providers.reduce((n, p) => n + Object.keys(p.efforts ?? {}).length, 0)} models</Text>
        ) : (
          <Text dimColor>Disable</Text>
        ),
        onSelect: () => setSub({ n: "effort" }),
      },
      searchRow,
      {
        label: "Providers",
        value: String(router.providers.length),
        onSelect: () => setSub({ n: "providers" }),
      },
      portRow,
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
          onBack={back}
          onEscape={sub.n === root ? onEscape : undefined}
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
