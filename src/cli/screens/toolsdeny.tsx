/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/toolsdeny.tsx (Claude Tools Disable: hide tools from the model via permissions.deny) */

import { Box, Text } from "ink";
import type { Json } from "../../config";
import { LEAN_DISABLED, loadToolsCatalog, toolEntries, toolSections, type RouterConfig } from "../../router";
import { deniedTools, withDeniedTools } from "../data/toolsdeny";
import { toolSearchDisabled, withToolSearchEnv } from "../data/settings";
import { Hint, Menu, type MenuItem } from "../ui/menu";
import { chromeFor, useChrome, useTerminal } from "../ui/terminal";
import { withPermissions } from "../../config";

const kTok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function ToolsDenyScreen({
  cfg,
  router,
  commit,
  onBack,
}: {
  cfg: Json;
  router: RouterConfig;
  commit: (next: Json, msg: string) => boolean;
  onBack: () => void;
}) {
  const { rows, columns } = useTerminal();
  const hint = "↑↓/jk select · ←/→/Enter toggle · Esc back · restart Claude Code to apply";
  const denied = deniedTools(cfg);
  const off = new Set(denied);
  // sizes come from tools-catalog.json: they appear once Claude Code has gone through the router
  const entries = toolEntries(loadToolsCatalog(), denied).filter((e) => !/^(mcp|plugin)_/.test(e.name));
  const { normal, risky } = toolSections(entries);
  const enabled = entries.filter((e) => !off.has(e.name));
  const sum = (list: typeof entries) => list.reduce((n, e) => n + e.tokens, 0);
  const { reserved, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 3, // app frame, title, summary line
    hint,
  });

  const save = (tools: string[], msg: string) => {
    const next = withPermissions(cfg, (p) => {
      const deny = withDeniedTools(cfg, tools);
      if (deny.length) p.deny = deny;
      else delete p.deny;
    });
    return commit(withToolSearchEnv(next, toolSearchDisabled(router.disabledTools, next)), msg);
  };
  const toggle = (name: string, why?: string) => {
    const wasOff = off.has(name);
    save(
      wasOff ? denied.filter((n) => n !== name) : [...denied, name],
      `${name}: ${wasOff ? "enabled" : "disabled"}${!wasOff && why ? ` · not recommended: ${why}` : ""}`,
    );
  };
  const row = (e: (typeof entries)[number], risky: boolean): MenuItem => {
    const t = () => toggle(e.name, risky ? e.hint : undefined);
    return {
      label: risky ? `⚠ ${e.name}` : e.name,
      flag: !off.has(e.name),
      value: (
        <Text dimColor>
          {e.group}
          {e.tokens ? ` · ~${kTok(e.tokens)} tok` : ""}
          {risky && off.has(e.name) ? " · off!" : ""}
        </Text>
      ),
      onSelect: t,
      onLeft: t,
      onRight: t,
    };
  };

  const items: MenuItem[] = [
    { label: "Enable all", value: <Text dimColor>{entries.length} tools</Text>, onSelect: () => save([], "All tools enabled") },
    {
      label: "Lean preset",
      value: <Text dimColor>disable rarely used</Text>,
      onSelect: () => save([...LEAN_DISABLED], `Lean preset: ${LEAN_DISABLED.length} tools disabled`),
    },
    ...normal.map((e) => row(e, false)),
    ...risky.map((e) => row(e, true)),
    { label: "← Back", onSelect: onBack },
  ];

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Claude Tools Disable
      </Text>
      <Text dimColor wrap="truncate-end">
        Sent to model: {enabled.length}/{entries.length} tools · permissions.deny in settings.json
        {entries.some((e) => !e.tokens) ? " · sizes appear after a run through the Router" : ""}
      </Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} cursorKey="toolsdeny" reserved={reserved} />
      </Box>
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
