/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/statusline.tsx (statusline plugin: which figures the line under the prompt shows)

 * Context counter, model title, effort and - only for an Anthropic subscription - the usage percent with
 * its window. Saved to ~/.claude-config/statusline.json on every change; the plugin re-reads it
 * on the next draw, so there is nothing to restart. */

import { useState } from "react";
import { Box, Text } from "ink";
import { Hint, Menu, NAV_HINT, type MenuItem } from "../ui/menu";
import { chromeFor, useChrome, useTerminal } from "../ui/terminal";
import {
  loadStatusline,
  saveStatusline,
  WINDOW_ORDER,
  windowLabel,
  type StatuslineConfig,
} from "../data/statusline";

export function StatuslineScreen({
  subscription,
  onBack,
  onSaved,
}: {
  /** the Anthropic subscription is in use: the usage rows exist only then */
  subscription: boolean;
  onBack: () => void;
  onSaved: (text: string) => void;
}) {
  const { rows, columns } = useTerminal();
  const [cfg, setCfg] = useState<StatuslineConfig>(() => loadStatusline());
  const hint = `${NAV_HINT} · ←/→/Enter toggle · applies at once`;
  const { reserved, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 2, // app frame, title, the blank under it
    hint,
  });

  const change = (next: StatuslineConfig, msg: string) => {
    try {
      saveStatusline(next);
      setCfg(next);
      onSaved(`✓ ${msg}`);
    } catch (e) {
      onSaved(`✗ Could not save statusline.json: ${(e as Error).message}`);
    }
  };
  const flag = (key: "context" | "usage" | "model" | "effort" | "hideHints", label: string): MenuItem => {
    const toggle = () => change({ ...cfg, [key]: !cfg[key] }, `${label}: ${cfg[key] ? "off" : "on"}`);
    return { label, flag: cfg[key], onSelect: toggle, onLeft: toggle, onRight: toggle };
  };
  const cycle = (step: number) => {
    const i = WINDOW_ORDER.indexOf(cfg.usageWindow);
    const w = WINDOW_ORDER[(i + step + WINDOW_ORDER.length) % WINDOW_ORDER.length]!;
    change({ ...cfg, usageWindow: w }, `Usage window: ${windowLabel(w)}`);
  };

  const items: MenuItem[] = [
    flag("context", "Context counter (used/total)"),
    ...(subscription ? [flag("usage", "Usage (subscription)")] : []),
    flag("model", "Model title"),
    flag("effort", "Effort (after the model)"),
    flag("hideHints", "Hide key hints"),
    ...(subscription
      ? [
          {
            label: "Usage window",
            value: windowLabel(cfg.usageWindow),
            onSelect: () => cycle(1),
            onLeft: () => cycle(-1),
            onRight: () => cycle(1),
          } satisfies MenuItem,
        ]
      : []),
    { label: "← Back", onSelect: onBack },
  ];

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Statusline
      </Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} cursorKey="statusline" reserved={reserved} />
      </Box>
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
