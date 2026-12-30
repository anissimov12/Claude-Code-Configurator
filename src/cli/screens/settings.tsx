/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/settings.tsx (permission modes, privacy flags, attribution watermarks, 1M suffix, max context, numerics) */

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
  PRIVACY_FLAGS,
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
  attrOff,
  onAttribution,
  onTimezone,
  diffSyntax,
  onDiffSyntax,
  onUi,
  onBack,
  setup,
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
  attrOff: boolean;
  onAttribution: () => void;
  onTimezone: () => void;
  diffSyntax: boolean;
  onDiffSyntax: () => void;
  onUi: (key: keyof RouterConfig["ui"]) => void;
  onBack: () => void;
  /** Welcome setup: Privacy carries (RECOMMENDED), the last row finishes the setup, Esc asks to leave */
  setup?: { onFinish: () => void; onEscape: () => void };
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const { rows, columns } = useTerminal();
  const hint = editing
    ? "Digits only · empty = default · " + EDIT_HINT
    : `↑↓ select · ←/→/Enter toggle · Enter on a number - edit · Esc ${setup ? "leave the setup" : "back"}`;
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

  /* a flag counts as set when it carries its disable value: "1" normally, "0" for an off-style
   * one (CLAUDE_CODE_ATTRIBUTION_HEADER=0) */
  const privateOf = (f: { key: string; off?: string }) =>
    f.off ? env[f.key] === f.off : isOn(env, f.key);
  const allPrivate = PRIVACY_FLAGS.every(privateOf);

  /* a flag counts as set when it carries its disable value: "1" normally, "0" for an off-style
   * one (CLAUDE_CODE_ATTRIBUTION_HEADER=0) */
  const flagToggle = (s: (typeof BOOL_SETTINGS)[number]): MenuItem => {
    // `on`/`off` describe a feature whose values are explicit (Tool search: true/false).
    // An absent value means the feature's default, which is on for Tool search.
    const on = s.on ? env[s.key] !== s.off : s.off ? env[s.key] === s.off : isOn(env, s.key);
    const toggle = () => {
      const value = on ? (s.off ?? null) : (s.on ?? "1");
      return apply({ [s.key]: value }, `${s.label}: ${on ? "off" : "on"}`);
    };
    return { label: s.label, flag: on, onSelect: toggle, onLeft: toggle, onRight: toggle };
  };
  const priv = BOOL_SETTINGS.filter((s) => s.privacy);
  const rest = BOOL_SETTINGS.filter((s) => !s.privacy && s.key !== "ENABLE_TOOL_SEARCH");
  const toolSettings = BOOL_SETTINGS.filter((s) => s.key === "ENABLE_TOOL_SEARCH");

  const items: MenuItem[] = [
    { label: "Privacy", section: true, onSelect: () => {} },
    {
      label: "Privacy: disable everything",
      badge: setup ? "(RECOMMENDED)" : undefined,
      flag: allPrivate,
      onSelect: () =>
        apply(
          Object.fromEntries(
            PRIVACY_FLAGS.map((f) => [f.key, allPrivate ? null : (f.off ?? "1")]),
          ),
          allPrivate
            ? "Telemetry and traffic enabled"
            : "Telemetry, reports and extra traffic disabled",
        ),
    },
    ...priv.map(flagToggle),
    {
      label: "Disable Claude attribution",
      flag: attrOff,
      onSelect: onAttribution,
      onLeft: onAttribution,
      onRight: onAttribution,
    },
    {
      label: "Time zone from IP",
      flag: Boolean(env.TZ),
      value: env.TZ ? <Text>{env.TZ}</Text> : undefined,
      onSelect: onTimezone,
      onLeft: onTimezone,
      onRight: onTimezone,
    },
    { label: "Interface", section: true, onSelect: () => {} },
    ...rest.map(flagToggle),
    {
      label: "Diffs syntax highlighting",
      flag: diffSyntax,
      onSelect: onDiffSyntax,
      onLeft: onDiffSyntax,
      onRight: onDiffSyntax,
    },
    {
      label: "Hide “Not logged in” notice",
      flag: router.hideLogin,
      onSelect: onHideLogin,
      onLeft: onHideLogin,
      onRight: onHideLogin,
    },
    {
      label: "1M suffix in /model",
      flag: router.suffix1m,
      onSelect: onSuffix1m,
      onLeft: onSuffix1m,
      onRight: onSuffix1m,
    },
    { label: "TUI", section: true, onSelect: () => {} },
    ...(
      [
        ["disableBadges", "Disable badges (NEW, BETA, etc)"],
        ["disableNotes", "Disable notes"],
        ["hideDesktop", "Hide Claude Desktop Router"],
        ["ignoreUpdate", "Ignore update"],
      ] as const
    ).map(
      ([key, label]): MenuItem => ({
        label,
        flag: router.ui[key],
        onSelect: () => onUi(key),
        onLeft: () => onUi(key),
        onRight: () => onUi(key),
      }),
    ),
    { label: "Tools", section: true, onSelect: () => {} },
    ...toolSettings.map(flagToggle),
    { label: "Permissions", section: true, onSelect: () => {} },
    {
      label: "Disable auto mode",
      flag: autoModeOff,
      onSelect: onAutoMode,
      onLeft: onAutoMode,
      onRight: onAutoMode,
    },
    {
      label: "Default permission mode",
      value: mode ? (
        <Text>{modeLabel(mode)}</Text>
      ) : (
        <Text dimColor>default (manual)</Text>
      ),
      onSelect: () => onMode(1),
      onLeft: () => onMode(-1),
      onRight: () => onMode(1),
    },
    { label: "Limits", section: true, onSelect: () => {} },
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
    ...(setup ? [{ label: "✔ Finish setup", onSelect: setup.onFinish }] : []),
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
          onEscape={setup?.onEscape}
          isActive={editing === null}
          cursorKey="settings"
          reserved={reserved}
        />
      </Box>
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
