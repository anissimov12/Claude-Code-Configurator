/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/tools.tsx (enable/disable the tools sent to the model) */

import { useEffect, useState } from "react";
import { Box, Text } from "ink";
import {
  importToolsFromLog,
  isMcpPluginTool,
  LEAN_DISABLED,
  loadToolsCatalog,
  SYSTEM_LOG_FILE,
  toolEntries,
  toolSections,
  type RouterConfig,
  type ToolCatalog,
} from "../../router";
import type { Json } from "../../config";
import { TOOL_SEARCH_ENV, toolSearchDisabled, withToolSearchEnv } from "../data/settings";
import { Hint, Menu, type MenuItem } from "../ui/menu";
import { chromeFor, useChrome, useTerminal } from "../ui/terminal";
import { keepIfSame } from "../ui/util";

const kTok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function ToolsScreen({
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
  const [cat, setCat] = useState<ToolCatalog>(() => loadToolsCatalog());
  const { rows, columns } = useTerminal();
  const hint = "↑↓/jk select · ←/→/Enter toggle · Esc back · applies to the next request";
  const allEntries = toolEntries(cat, router.disabledTools);
  const off = new Set(router.disabledTools);
  const isOff = (name: string) => off.has(name) || (router.ignoreMcp && isMcpPluginTool(name));
  // Ignore MCP drops them wholesale: no point listing them row by row
  const entries = router.ignoreMcp ? allEntries.filter((e) => !isMcpPluginTool(e.name)) : allEntries;
  const { normal, risky } = toolSections(entries);
  const enabled = entries.filter((e) => !isOff(e.name));
  const sum = (list: typeof entries) => list.reduce((n, e) => n + e.tokens, 0);
  const dropped = entries.length - enabled.length;
  const hiddenMcp = allEntries.length - entries.length;
  /* the "⚠ Disabling is not recommended" header used to be pinned above the list whenever the
   * cursor was inside the risky rows. It is gone: the risky rows themselves still say everything
   * - the ⚠ prefix in the label, the off! mark when disabled, and the reason in the notification */
  const { reserved, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 3, // app frame, title, summary line
    hint,
  });

  // tools Claude Code announces appear here as soon as the router has seen a request
  useEffect(() => {
    const t = setInterval(() => setCat((prev) => keepIfSame(prev, loadToolsCatalog())), 2000);
    return () => clearInterval(t);
  }, []);

  const save = (patch: Partial<RouterConfig>, msg: string) => {
    const next = { ...router, ...patch };
    const nextOff = toolSearchDisabled(next.disabledTools, cfg);
    const desired = nextOff ? "false" : "true";
    const envChanged = patch.disabledTools !== undefined && cfg.env?.[TOOL_SEARCH_ENV] !== desired;
    if (!setRouter(next)) return;
    if (envChanged) {
      if (!commit(withToolSearchEnv(cfg, nextOff), msg)) {
        // Keep the two files consistent if the settings write fails.
        setRouter(router);
        return;
      }
    }
    notify(true, msg);
  };
  const toggle = (name: string, riskyHint?: string) => {
    const wasOff = off.has(name);
    // a "Disabling is not recommended" tool says why when the user turns it off anyway
    const why = !wasOff && riskyHint ? ` · not recommended: ${riskyHint}` : "";
    save(
      { disabledTools: wasOff ? router.disabledTools.filter((n) => n !== name) : [...router.disabledTools, name] },
      `${name}: ${wasOff ? "enabled" : "disabled"}${why}: applies to the next request`,
    );
  };
  const toggleIgnoreMcp = () =>
    save(
      { ignoreMcp: !router.ignoreMcp },
      `Ignore MCP: ${router.ignoreMcp ? "off" : "on"}`,
    );
  /* the prompt log lives here because this screen is where it is used: the import below reads it */
  const toggleSysLog = () =>
    save(
      { logSystemPrompts: !router.logSystemPrompts },
      router.logSystemPrompts
        ? "Log system prompts: off - applies immediately"
        : `Log system prompts: on - ${SYSTEM_LOG_FILE} (applies immediately)`,
    );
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
    { label: "Enable all", value: <Text dimColor>{entries.length} tools</Text>, onSelect: () => save({ disabledTools: [] }, "All tools enabled") },
    {
      label: "Lean preset",
      value: <Text dimColor>disable rarely used</Text>,
      onSelect: () => save({ disabledTools: [...LEAN_DISABLED] }, `Lean preset: ${LEAN_DISABLED.length} tools disabled`),
    },
    { label: "Import from system-prompts.log", onSelect: importLog },
    {
      label: "Log system prompts",
      flag: router.logSystemPrompts,
      value: <Text dimColor>for the import above</Text>,
      onSelect: toggleSysLog,
      onLeft: toggleSysLog,
      onRight: toggleSysLog,
    },
    {
      label: "Ignore MCP (mcp_...)",
      flag: router.ignoreMcp,
      onSelect: toggleIgnoreMcp,
      onLeft: toggleIgnoreMcp,
      onRight: toggleIgnoreMcp,
    },
    ...normal.map((e): MenuItem => {
      const on = !isOff(e.name);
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
    ...risky.map((e): MenuItem => {
      const on = !isOff(e.name);
      const t = () => toggle(e.name, e.hint);
      return {
        label: `⚠ ${e.name}`,
        flag: on,
        value: (
          <Text dimColor>
            {e.group}
            {e.tokens ? ` · ~${kTok(e.tokens)} tok` : ""}
            {isOff(e.name) ? " · off!" : ""}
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
        Claude Tools Hooker
      </Text>
      <Text dimColor wrap="truncate-end">
        Sent to model: {enabled.length}/{entries.length} tools · ~{kTok(sum(enabled))} of ~{kTok(sum(entries))} tok/request
        {hiddenMcp > 0 ? ` · ${hiddenMcp} mcp_/plugin_ hidden` : ""}
        {dropped > 0 ? ` · ${dropped} disabled` : ""}
        {entries.some((e) => !e.tokens) ? " · sizes appear after the 1st request" : ""}
      </Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} cursorKey="tools" reserved={reserved} />
      </Box>
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
