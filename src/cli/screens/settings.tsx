/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/settings.tsx (permission modes, privacy flags, 1M suffix, max context, numerics) */

import { useState } from "react";
import { Box, Text, useInput } from "ink";
import TextInput from "ink-text-input";
import type { Env } from "../../config";
import type { RouterConfig } from "../../router";
import {
  BOOL_SETTINGS,
  isOn,
  modeLabel,
  NUM_SETTINGS,
  PRIVACY_KEYS,
  type DefaultMode,
} from "../data/settings";
import { EDIT_HINT, Hint, Menu, type MenuItem } from "../ui/menu";
import { chromeFor, useChrome, useTerminal } from "../ui/terminal";

export function Settings({
  env,
  apply,
  router,
  mode,
  autoModeOff,
  onMode,
  onAutoMode,
  onMaxContext,
  onHideLogin,
  onSuffix1m,
  onBack,
}: {
  env: Env;
  apply: (changes: Record<string, string | null>, msg: string) => void;
  router: RouterConfig;
  mode: DefaultMode | null;
  autoModeOff: boolean;
  onMode: (step: number) => void;
  onAutoMode: () => void;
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
      label: "1M suffix in /model",
      badge: "(BETA)",
      flag: router.suffix1m,
      onSelect: onSuffix1m,
      onLeft: onSuffix1m,
      onRight: onSuffix1m,
    },
    {
      label: "Disable auto mode",
      badge: "(NEW)",
      flag: autoModeOff,
      onSelect: onAutoMode,
      onLeft: onAutoMode,
      onRight: onAutoMode,
    },
    {
      label: "Default permission mode",
      badge: "(NEW)",
      value: mode ? (
        <Text>{modeLabel(mode)}</Text>
      ) : (
        <Text dimColor>default (manual)</Text>
      ),
      onSelect: () => onMode(1),
      onLeft: () => onMode(-1),
      onRight: () => onMode(1),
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
