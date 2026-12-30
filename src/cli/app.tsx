#!/usr/bin/env bun

/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/app.tsx (main TUI (React/Ink base), point)*/
import { existsSync } from "node:fs";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Text, useApp } from "ink";
import {
  APP_VERSION,
  CONFIG_PATH,
  isAttributionOff,
  saveConfig,
  withAttribution,
  withEnv,
  withLoginHelper,
  withPermissions,
  type Json,
  type Env,
} from "../config";
import { CFG_FILE, loadRouter, saveRouter, type RouterConfig } from "../router";
import {
  ALIASES,
  applyProvider,
  detectProvider,
  PROVIDERS,
  readForm,
  type FormValues,
  type Provider,
} from "./data/providers";
import {
  describeRow,
  readPicker,
  splitModel,
  strip1m,
  syncDescriptions,
  writePicker,
  type PickerEntry,
} from "./data/picker";
import { activeOf, stripLegacyWindowEnv } from "./data/router";
import { autoModeDisabled, cycleMode, modeLabel, readDefaultMode } from "./data/settings";
import { detectIpZone } from "./data/timezone";
import {
  installPlugin,
  migrateRenamed,
  marketplaceSource,
  pluginsRoot,
  probePlugins,
  reinstallMarketplace,
  removePlugin,
  togglePlugin,
  type PluginState,
  type Probe,
} from "./data/plugins";
import { Hint, Menu, NAV_HINT, type MenuItem } from "./ui/menu";
import { chromeFor, ChromeContext, textRows, useTerminal } from "./ui/terminal";
import { ProviderForm } from "./screens/provider";
import { PickerScreen } from "./screens/picker";
import { ChangelogScreen } from "./screens/changelog";
import { KIND_LABEL, UpdateScreen } from "./screens/update";
import { checkForUpdate, installKind, type UpdateInfo } from "./data/update";
import { ExtraScreen } from "./screens/extra";
import { StatuslineScreen } from "./screens/statusline";
import { claudeLogin, hasSubscription } from "./data/subscription";
import { Settings } from "./screens/settings";
import { RouterScreen } from "./screens/router";
import { ToolsScreen } from "./screens/tools";
import { ToolsDenyScreen } from "./screens/toolsdeny";
import { deniedTools } from "./data/toolsdeny";
import { setUiPrefs } from "./ui/prefs";
import { ViewScreen } from "./screens/view";
import { WelcomeScreen } from "./screens/welcome";
import { Credits } from "./credits";

type Screen =
  | { name: "main" }
  | { name: "router" }
  | { name: "providers" }
  | { name: "form"; provider: Provider }
  | { name: "picker" }
  | { name: "extra" }
  | { name: "statusline" }
  | { name: "settings" }
  | { name: "tools" }
  | { name: "toolsdeny" }
  | { name: "changelog" }
  | { name: "update"; info: UpdateInfo }
  | { name: "view" }
  | { name: "credits" }
  | { name: "welcome" };

export function App({ initial, routerInitial }: { initial: Json; routerInitial?: RouterConfig }) {
  const { exit } = useApp();
  const [cfg, setCfg] = useState<Json>(initial);
  const [router, setRouterState] = useState<RouterConfig>(() => routerInitial ?? loadRouter());
  /* the Welcome setup: a fresh install (no router.json yet), or a setup a Ctrl+C cut off */
  const [screen, setScreen] = useState<Screen>(() =>
    !existsSync(CFG_FILE) || router.setupPending ? { name: "welcome" } : { name: "main" },
  );
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [mainRow, setMainRow] = useState(-1); // the main menu's cursor row (Menu reports it)
  setUiPrefs(router.ui); // the TUI switches (badges/notes/...) are read by every screen from one place
  const [probe, setProbe] = useState<Probe | null>(null);
  /* a newer GitHub release than this build (checked in the background, at most every 6 h); "Ignore update" in
   * Settings -> TUI turns the check and every sign of it off */
  const [newer, setNewer] = useState<UpdateInfo | null>(null);
  const update = router.ui.ignoreUpdate ? null : newer;
  useEffect(() => {
    if (router.ui.ignoreUpdate) return;
    let alive = true;
    void checkForUpdate().then((i) => alive && setNewer(i));
    return () => {
      alive = false;
    };
  }, [router.ui.ignoreUpdate]);
  /* `claude plugin ...` runs as a child process, asynchronously: the UI never waits for it.
   * A newer probe wins over an older one (probeSeq), and one mutation runs at a time (busyRef). */
  const probeSeq = useRef(0);
  const busyRef = useRef(false);
  const migrated = useRef(false);
  const reprobe = async () => {
    const seq = ++probeSeq.current;
    const next = await probePlugins();
    if (seq === probeSeq.current) setProbe(next);
    // a plugin this build renamed (context-counter → statusline) is moved over once per run
    if (next.ok && next.legacy.length && !migrated.current) {
      migrated.current = true;
      await exclusive(async () => {
        const r = await migrateRenamed(next, next.sourcePath ?? marketplaceSource(pluginsRoot()));
        setStatus(
          r.ok
            ? { ok: true, text: `✓ Plugin renamed: ${r.text} - restart Claude Code` }
            : { ok: false, text: `✗ Plugin rename failed: ${r.text}` },
        );
        await reprobe();
      });
    }
  };
  useEffect(() => {
    void reprobe();
  }, []);
  const { rows, columns } = useTerminal();
  const chrome = 3 + (status ? 1 + textRows(status.text, columns) : 0);
  /* the ✓/✗ line under the config path clears itself 4.5 s after it appears (the editor-closed
   * and toggle notices included); a new message replaces the line and restarts the timer */
  useEffect(() => {
    if (!status) return;
    const t = setTimeout(() => setStatus(null), 4500);
    return () => clearTimeout(t);
  }, [status]);
  const mainHint = "↑↓ select · →/Enter open · Ctrl+C quit";
  const providersHint = `● - active provider · ${NAV_HINT}`;
  const provChrome = chromeFor({ rows, columns, head: chrome + 2, hint: providersHint });

  const env: Env = cfg.env ?? {};
  const current = detectProvider(env);
  const picker = readPicker(cfg);
  const go = (s: Screen) => setScreen(s);
  const home = () => go({ name: "main" });

  const commit = (next: Json, msg: string): boolean => {
    try {
      /* every save re-applies ccfg's single key path: settings.json holds the key either in
       * apiKeyHelper ("Hide Not logged in notice") or in env.ANTHROPIC_AUTH_TOKEN, never both -
       * both is what Claude Code warns about on start-up, and router on/off toggles it */
      const r = loadRouter();
      next = withLoginHelper(next, r.hideLogin, r);
      next = stripLegacyWindowEnv(next); // a leftover CLAUDE_CODE_MAX_CONTEXT_TOKENS never survives a save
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

  // settings.json's modelPicker follows the router: on start, and after any router change -
  // bound rows always carry "{provider} · {context}" as the router currently knows it
  useEffect(() => {
    if (!router.providers.length) return;
    const synced = syncDescriptions(cfg, router.providers, current.name);
    if (synced) {
      saveConfig(synced);
      setCfg(synced);
    }
  }, [router.providers]);

  /* the main menu's last row is Credits or "Show current config"; ←/→ flip it and router.json (ui.configRow) remembers */
  const flipLastRow = () => setRouter({ ...router, ui: { ...router.ui, configRow: !router.ui.configRow } });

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

  // env.TZ = the zone of the current IP, so "Resets 9pm (<zone>)" in /usage does not show the real region
  const toggleTimezone = async () => {
    if (env.TZ) return void applyEnv({ TZ: null }, "Time zone from IP: off");
    setStatus({ ok: true, text: "… detecting the time zone of the IP" });
    const zone = await detectIpZone();
    if (!zone) return setStatus({ ok: false, text: "✗ Could not detect the time zone (no network?)" });
    applyEnv({ TZ: zone }, `Time zone from IP: ${zone} - restart Claude Code to apply`);
  };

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
        out.push({
          model: router.enabled && router.suffix1m ? `${c.model}[1m]` : c.model,
          label: `${c.name} · ${c.from}`,
          description: describeRow(c.model, router.providers, c.from),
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

  // permissions.defaultMode / permissions.disableAutoMode (settings.json top-level, not env)
  const mode = readDefaultMode(cfg);
  const cycleDefaultMode = (step: number) => {
    const next = cycleMode(mode, step);
    const stored = next === "manual" ? "default" : next; // Claude Code stores manual as "default"
    commit(withPermissions(cfg, (p) => void (p.defaultMode = stored)), `Default permission mode: ${modeLabel(next)}`);
  };

  const toggleAutoMode = () => {
    const off = autoModeDisabled(cfg);
    commit(withPermissions(cfg, (p) => void (off ? delete p.disableAutoMode : (p.disableAutoMode = "disable"))), `Auto mode: ${off ? "allowed" : "disabled"}`);
  };

  // settings.json top-level "attribution": "" / "" / false drop the Claude Code watermarks
  const toggleAttribution = () => {
    const on = isAttributionOff(cfg);
    commit(withAttribution(cfg, !on), `Claude attribution: ${on ? "restored" : "watermarks disabled"}`);
  };

  // settings.json top-level "syntaxHighlightingDisabled": true turns off syntax colors in diffs;
  // the default (key absent) is on, so enabling again deletes the key
  const toggleDiffSyntax = () => {
    const off = cfg.syntaxHighlightingDisabled === true;
    const next = { ...cfg };
    if (off) delete next.syntaxHighlightingDisabled;
    else next.syntaxHighlightingDisabled = true;
    commit(next, `Diffs syntax: ${off ? "on" : "off"}`);
  };

  // Extra (plugins): install / on-off / delete through `claude plugin ... --json`. Claude Code
  // owns the settings.json keys (extraKnownMarketplaces, enabledPlugins) — ccfg only shells out,
  // so its atomic saves never touch them. Every change lands at the next Claude Code start.
  const exclusive = async (work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      await work();
    } finally {
      busyRef.current = false;
    }
  };
  const toggleExtraPlugin = (p: PluginState) => exclusive(async () => {
    setStatus({ ok: true, text: `… ${p.name}` });
    if (!p.installed) {
      const src = probe?.sourcePath ?? marketplaceSource(pluginsRoot());
      if (p.stale) {
        const rp = await reinstallMarketplace(src);
        if (!rp.ok) {
          setStatus({ ok: false, text: `✗ Marketplace re-add failed: ${rp.text}` });
          return;
        }
      }
      const r = await installPlugin(p.id, src);
      setStatus(
        r.ok
          ? { ok: true, text: `✓ ${p.name} installed - restart Claude Code to see the plugin` }
          : { ok: false, text: `✗ Install failed: ${r.text}` },
      );
      await reprobe();
      return;
    }
    const r = await togglePlugin(p.id, !p.enabled);
    if (!r.ok) {
      setStatus({ ok: false, text: `✗ ${p.enabled ? "Disable" : "Enable"} failed: ${r.text}` });
      return;
    }
    // p.enabled is the state BEFORE the toggle: re-pin only when switching a stale plugin ON;
    // switching it off must stay off (a reinstall would turn it back on)
    if (!p.enabled && p.stale) {
      const src = probe?.sourcePath ?? marketplaceSource(pluginsRoot());
      const rp = await reinstallMarketplace(src);
      const ri = rp.ok ? await installPlugin(p.id, src) : null;
      setStatus(
        rp.ok && ri && ri.ok
          ? { ok: true, text: `✓ ${p.name} on (re-pinned to this ccfg's files) - restart Claude Code` }
          : { ok: false, text: `✗ Re-pin failed: ${rp.text}${ri ? ` ${ri.text}` : ""}` },
      );
      await reprobe();
      return;
    }
    setStatus({
      ok: true,
      text: `✓ ${p.name} ${p.enabled ? "off" : "on"} - restart Claude Code to apply`,
    });
    await reprobe();
  });
  const removeExtraPlugin = (p: PluginState) => exclusive(async () => {
    if (!p.installed) return;
    setStatus({ ok: true, text: `… ${p.name}` });
    const lastOfMarketplace = (probe?.cliInstalled.length ?? 0) <= 1;
    const r = await removePlugin(p.id, lastOfMarketplace);
    if (!r.ok) {
      setStatus({ ok: false, text: `✗ Delete failed: ${r.text}` });
      return;
    }
    setStatus({
      ok: true,
      text: `✓ ${p.name} deleted${r.removedMarketplace ? " (marketplace removed with it)" : ""} - restart Claude Code${r.text ? ` (warning: ${r.text})` : ""}`,
    });
    await reprobe();
  });

  // Max context: the router's hard cap on every model's window, the number Scale usage divides by.
  // It lives only in router.json (hot reload), so it applies to the next request - no restart.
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

  const notify = (ok: boolean, text: string) => setStatus({ ok, text: `${ok ? "✓" : "✗"} ${text}` });
  const settingsProps = {
    env,
    apply: applyEnv,
    router,
    mode,
    autoModeOff: autoModeDisabled(cfg),
    onMode: cycleDefaultMode,
    onAutoMode: toggleAutoMode,
    onMaxContext: setMaxContext,
    onHideLogin: toggleHideLogin,
    attrOff: isAttributionOff(cfg),
    onAttribution: toggleAttribution,
    onSuffix1m: toggleSuffix1m,
    onTimezone: toggleTimezone,
    diffSyntax: cfg.syntaxHighlightingDisabled !== true,
    onDiffSyntax: toggleDiffSyntax,
    onUi: (key: keyof RouterConfig["ui"]) => setRouter({ ...router, ui: { ...router.ui, [key]: !router.ui[key] } }),
  };
  const pickerScreen = (rset: (next: RouterConfig) => boolean, onBack: () => void) => (
    <PickerScreen
      options={picker.options}
      replace={picker.replace}
      importable={importable}
      restricted={Array.isArray(cfg.availableModels)}
      router={router}
      setRouter={rset}
      bind={router.enabled}
      currentName={current.name}
      save={(options, replace, msg) => commit(writePicker(cfg, options, replace), msg)}
      notify={notify}
      onBack={onBack}
    />
  );

  let body: ReactNode;

  if (screen.name === "welcome") {
    /* every save of the setup marks it unfinished, so a Ctrl+C brings it back (with the progress);
     * finishing, or leaving with Esc -> Yes, clears the mark - and writes router.json, which is
     * what tells the next start that this is no longer a fresh install */
    const setupRouter = (next: RouterConfig) => setRouter({ ...next, setupPending: true });
    const done = () => {
      if (setRouter({ ...loadRouter(), setupPending: undefined })) {
        setStatus({ ok: true, text: "✓ Setup done - everything is in the menu below; restart Claude Code to apply" });
        home();
      }
    };
    body = (
      <WelcomeScreen
        resumeMode={!router.providers.length ? "router" : router.claudePassthrough ? "mixed" : "router"}
        checkMixed={() => {
          // macOS keeps the login in the Keychain, out of claudeLogin()'s reach: do not block there
          if (process.platform === "darwin" || claudeLogin()) return true;
          notify(false, "No Claude subscription login found - run `claude`, sign in with Pro/Max, then pick Claude + Router again");
          return false;
        }}
        models={picker.options.length}
        renderRouter={(entry, nav, mixed) => (
          <RouterScreen
            router={router}
            setRouter={setupRouter}
            cfg={cfg}
            commit={commit}
            notify={notify}
            onBack={nav.onBack}
            entry={entry}
            onNext={nav.onNext}
            onEscape={nav.onEscape}
            passthrough={mixed}
          />
        )}
        renderPicker={(onBack) => pickerScreen(setupRouter, onBack)}
        renderSettings={(nav) => (
          <Settings {...settingsProps} onBack={nav.onBack} setup={{ onFinish: nav.onFinish, onEscape: nav.onEscape }} />
        )}
        onDone={done}
      />
    );
  } else 
if (screen.name === "main") {
    const mainItems: MenuItem[] = [
      {
        label: "⇄ Router",
        value: router.enabled
          ? `● on · ${activeOf(router)?.name ?? "no provider"}`
          : "off",
        onSelect: () => go({ name: "router" }),
      },
      { label: "⇉ Connection", value: router.enabled ? "via Router" : current.name, onSelect: () => go({ name: "providers" }) },
      { label: "≅ Models (/models)", value: `${picker.options.length} items`, onSelect: () => go({ name: "picker" }) },
      { label: "⚙ Settings (for claude)", onSelect: () => go({ name: "settings" }) },
      {
        label: "✚ Extra (plugins)",
        value: probe
          ? probe.ok
            ? `${probe.plugins.filter((p) => p.installed && p.enabled).length}/${probe.plugins.length} on`
            : "no claude CLI"
          : "…",
        onSelect: () => go({ name: "extra" }),
      },
      { label: "≡ Changelog", badge: "(NEW)", onSelect: () => go({ name: "changelog" }) },
      {
        label: router.ui.configRow ? "Show current config" : "♥ Credits",
        onSelect: () => go({ name: router.ui.configRow ? "view" : "credits" }),
        onLeft: flipLastRow,
        onRight: flipLastRow,
      },
    ];
    const switchRow = mainItems.length - 1; // Credits / Show current config: the row ←/→ flip
    if (update)
      mainItems.push({
        label: `⭳ Update to ${update.tag}`,
        value: <Text dimColor>{KIND_LABEL[installKind()]}</Text>,
        onSelect: () => go({ name: "update", info: update }),
      });
    /* on the last row → no longer just opens it: ←/→ flip Credits / Show current config, and the controls say so
     * (only while the cursor is there) */
    const onSwitchRow = mainRow === switchRow;
    const hint = onSwitchRow ? "↑↓ select · Enter open · ←/→ switch · Ctrl+C quit" : mainHint;
    const mainChrome = chromeFor({ rows, columns, head: chrome, hint });
    body = (
      <>
        <Menu cursorKey="main" reserved={mainChrome.reserved} onCursor={setMainRow} items={mainItems} />
        {mainChrome.showHint ? <Hint>{hint}</Hint> : null}
      </>
    );
  } else if (screen.name === "providers") {
    body = (
      <>
        <Text bold wrap="truncate-end">
          Connection
        </Text>
        <Box marginTop={1}>
          <Menu
            onBack={home}
            cursorKey="providers"
            reserved={provChrome.reserved}
            items={[
              { label: "Tools", section: true, onSelect: () => {} },
              {
                label: "Claude Tools Disable",
                value: deniedTools(cfg).length ? `${deniedTools(cfg).length} off` : undefined,
                onSelect: () => go({ name: "toolsdeny" }),
              },
              { label: "Providers", section: true, onSelect: () => {} },
              ...PROVIDERS.map((p) => ({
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
    body = pickerScreen(setRouter, home);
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
    body = <Settings {...settingsProps} onBack={home} />;
  } else if (screen.name === "extra") {
    body = probe ? (
      <ExtraScreen
        probe={probe}
        onToggle={toggleExtraPlugin}
        onRemove={removeExtraPlugin}
        onConfigure={() => go({ name: "statusline" })}
        onBack={home}
      />
    ) : (
      <Box flexDirection="column">
        <Text bold>Extra (plugins)</Text>
        <Box marginTop={1}>
          <Text dimColor>Reading Claude Code's plugin registry…</Text>
        </Box>
      </Box>
    );
  } else if (screen.name === "statusline") {
    body = (
      <StatuslineScreen
        subscription={hasSubscription(env, router)}
        onSaved={(text) => setStatus({ ok: text.startsWith("✓"), text })}
        onBack={() => go({ name: "extra" })}
      />
    );
  } else if (screen.name === "changelog") {
    body = <ChangelogScreen onBack={home} />;
  } else if (screen.name === "update") {
    body = (
      <UpdateScreen
        info={screen.info}
        kind={installKind()}
        router={router}
        onUpdated={() => setNewer(null)}
        onBack={home}
      />
    );
  } else if (screen.name === "toolsdeny") {
    body = <ToolsDenyScreen cfg={cfg} router={router} commit={commit} onBack={() => go({ name: "providers" })} />;
  } else if (screen.name === "tools") {
    body = (
      <ToolsScreen
        router={router}
        setRouter={setRouter}
        cfg={cfg}
        commit={commit}
        notify={(ok, text) => setStatus({ ok, text: `${ok ? "✓" : "✗"} ${text}` })}
        onBack={() => go({ name: "settings" })}
      />
    );
  } else if (screen.name === "credits") {
    body = null; // drawn on the whole terminal below, outside the app frame
  } else {
    body = <ViewScreen cfg={cfg} onBack={home} />;
  }

  // the credits own the whole terminal: no title, config path or status line around them
  if (screen.name === "credits") return <Credits onClose={home} />;

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text bold wrap="truncate-end">
        Claude Code Configurator · v{APP_VERSION}
        {update && screen.name === "main" ? ` · ↑ ${update.tag} available` : ""}
      </Text>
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
