/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/extra.tsx (Extra: ccfg's optional plugins, managed through Claude Code's own plugin CLI)

 * Rows are ccfg's marketplace catalog (plugins/.claude-plugin/marketplace.json) crossed with
 * `claude plugin list --json`, probed by the app. Enter installs a plugin not in Claude Code yet,
 * and on an installed one it flips enabled/disabled (the enabledPlugins key — Claude Code writes it
 * itself); d uninstalls (after a second d), a separate row (or s) opens the statusline plugin's settings, and Claude Code removes its copy of the plugin, taking the marketplace
 * declaration with it when the plugin was the marketplace's last one. Hooks load at session start
 * only: every change lands at the next Claude Code start, and the hint says so. */

import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { Hint, Menu, NAV_HINT, type MenuItem } from "../ui/menu";
import { chromeFor, textRows, useChrome, useTerminal } from "../ui/terminal";
import type { PluginState, Probe } from "../data/plugins";

const stateOf = (p: PluginState): string =>
  p.installed
    ? p.stale
      ? "installed · from an older ccfg folder"
      : p.enabled
        ? "installed · on"
        : "installed · off"
    : p.available
      ? "not installed"
      : "files missing from this ccfg";

export function ExtraScreen({
  probe,
  onToggle,
  onRemove,
  onConfigure,
  onBack,
}: {
  probe: Probe;
  onToggle: (p: PluginState) => void;
  onRemove: (p: PluginState) => void;
  onConfigure: (p: PluginState) => void;
  onBack: () => void;
}) {
  const { rows, columns } = useTerminal();
  // the cursor row's plugin shows its own manifest description under the list
  const [at, setAt] = useState(0);
  const focused = probe.plugins[at];
  // only the statusline plugin has settings of its own (statusline.json)
  const configurable = (p?: PluginState) => p?.name === "statusline" && p.installed;
  // d removes the plugin from Claude Code entirely (on/off is Enter): it asks for a second d
  const [confirm, setConfirm] = useState<string | null>(null);
  const armed = confirm !== null && confirm === focused?.name;
  const hint = armed
    ? `Uninstall ${confirm} completely? d - yes, delete · any other key - cancel`
    : `${NAV_HINT} · Enter - install/on/off · d - uninstall (asks first) · restart Claude Code to apply`;
  const { reserved, showHint, showNote } = chromeFor({
    rows,
    columns,
    // app frame, title, and the blank under it; the CLI-missing line, which wraps when narrow
    head: useChrome() + 2 + (!probe.ok ? 1 + textRows(`✗ ${probe.error ?? ""}`, columns) : 0),
    hint,
    note: focused?.description,
  });

  useInput(
    (input, key) => {
      const plain = !key.meta && !key.ctrl && input.length === 1;
      if (plain && input === "d" && focused?.installed) {
        if (armed) {
          setConfirm(null);
          onRemove(focused);
        } else setConfirm(focused.name);
        return;
      }
      if (confirm !== null) setConfirm(null); // any other key cancels the pending uninstall
      if (plain && input === "s" && focused && configurable(focused)) onConfigure(focused);
    },
    { isActive: probe.ok }, // no d on the "claude CLI not on PATH" note screen
  );

  const items: MenuItem[] = [
    ...probe.plugins.map((p) => ({
      label: p.name,
      // the checkbox is the working state (enabled); the value column names how it got there
      flag: p.installed && p.enabled,
      value: `${p.version ? `${p.version} · ` : ""}${stateOf(p)}`,
      onSelect: () => onToggle(p),
      onRight: () => onToggle(p),
    })),
    // the statusline plugin's settings get a row of their own: a hidden key is easy to miss
    ...(probe.plugins.some(configurable)
      ? [{ label: "⚙ Statusline settings", value: "what the line under the prompt shows", onSelect: () => onConfigure(probe.plugins.find(configurable)!) }]
      : []),
    { label: "← Back", onSelect: onBack },
  ];

  const missing = probe.ok && !probe.plugins.length;

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Extra (plugins)
      </Text>
      {probe.ok ? null : (
        <Box marginTop={1}>
          <Text wrap="truncate-end">✗ {probe.error}</Text>
        </Box>
      )}
      {missing ? (
        <Box marginTop={1}>
          <Text dimColor wrap="truncate-end">
            ccfg's marketplace is empty - no plugins to offer
          </Text>
        </Box>
      ) : (
        <>
          <Box marginTop={1}>
            <Menu
              items={items}
              onBack={onBack}
              cursorKey="extra"
              reserved={reserved}
              isActive={probe.ok}
              onCursor={setAt}
            />
          </Box>
          {showNote && focused?.description ? <Hint>{focused.description}</Hint> : null}
          {showHint || armed ? <Hint>{hint}</Hint> : null}
        </>
      )}
    </Box>
  );
}
