/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/update.tsx (main menu -> Update: confirm, run, result)

 * The way to update follows how ccfg was installed (src/cli/data/update.ts): the release's own installer script,
 * npm, or - for a source checkout - a hint. Nothing runs before the person confirms. */

import { useState } from "react";
import { Box, Text, useApp } from "ink";
import { APP_VERSION } from "../../config";
import { isWin, routerHealth, stopRouter, type RouterConfig } from "../../router";
import {
  installHome,
  manualCommand,
  runUpdate,
  type InstallKind,
  type UpdateInfo,
} from "../data/update";
import { Hint, Menu, NAV_HINT, type MenuItem } from "../ui/menu";
import { chromeFor, useChrome, useTerminal } from "../ui/terminal";

export const KIND_LABEL: Record<InstallKind, string> = {
  script: "GitHub script",
  npm: "npm",
  manual: "from source",
};

type Phase = { n: "confirm" } | { n: "running"; line: string } | { n: "done"; ok: boolean; text: string; closing: boolean };

export function UpdateScreen({
  info,
  kind,
  router,
  onUpdated,
  onBack,
}: {
  info: UpdateInfo;
  kind: InstallKind;
  router: RouterConfig;
  /** the update went through: the main menu stops offering it */
  onUpdated: () => void;
  onBack: () => void;
}) {
  const { exit } = useApp();
  const { rows, columns } = useTerminal();
  const [phase, setPhase] = useState<Phase>({ n: "confirm" });

  // npm on Windows replaces the exe that is running: the router (the same exe) must not hold it either
  const stopsRouter = kind === "npm" && isWin;

  const note =
    kind === "script"
      ? `Runs the installer of the ${info.tag} release (its checksums are verified) into ${installHome()}. ` +
        "Your settings and ~/.claude-config are not touched. A running Router keeps the old version until it is restarted."
      : kind === "npm"
        ? isWin
          ? `Runs: ${manualCommand(kind, info)} in a new window after ccfg closes (Windows cannot replace a running exe). ` +
            "A running Router holds the same file, so it is stopped first; start it again after the update."
          : `Runs: ${manualCommand(kind, info)}. A running Router keeps the old version until it is restarted.`
        : "This copy runs from source (or from a build inside a repo checkout), so ccfg does not replace anything. " +
          `Update it by hand: ${manualCommand(kind, info)}`;

  const start = async () => {
    setPhase({ n: "running", line: "starting…" });
    if (stopsRouter) {
      setPhase({ n: "running", line: "stopping the Router…" });
      if (await routerHealth(router.port)) await stopRouter(router);
    }
    const r = await runUpdate(kind, info, (line) => setPhase({ n: "running", line }));
    if (r.ok) onUpdated();
    setPhase({ n: "done", ok: r.ok, text: r.text, closing: r.ok && r.exitNow === true });
    if (r.ok && r.exitNow) setTimeout(exit, 800);
  };

  const hint = phase.n === "running" ? "Updating - please wait" : NAV_HINT;
  const { reserved, showNote, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 5,
    hint,
    note: phase.n === "confirm" ? note : undefined,
  });

  let items: MenuItem[];
  if (phase.n === "confirm")
    items = [
      ...(kind === "manual"
        ? []
        : [{ label: stopsRouter ? "Stop the Router and update" : "Update now", onSelect: () => void start() } as MenuItem]),
      { label: "← Back", onSelect: onBack },
    ];
  else if (phase.n === "done")
    items = [
      ...(phase.ok && !phase.closing ? [{ label: "Exit ccfg", onSelect: exit } as MenuItem] : []),
      { label: "← Back", onSelect: onBack },
    ];
  else items = [];

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Update ccfg
      </Text>
      <Box marginTop={1} flexDirection="column">
        <Text wrap="truncate-end">
          v{APP_VERSION} → <Text bold>{info.tag}</Text>
          <Text dimColor>  ({KIND_LABEL[kind]})</Text>
        </Text>
        <Text dimColor wrap="truncate-end">
          {info.url}
        </Text>
        {phase.n === "running" ? (
          <Box marginTop={1}>
            <Text wrap="truncate-end">… {phase.line}</Text>
          </Box>
        ) : null}
        {phase.n === "done" ? (
          <Box marginTop={1} flexDirection="column">
            <Text bold>
              {!phase.ok
                ? "✗ Update failed"
                : phase.closing
                  ? "✓ ccfg closes; the update continues in the new window"
                  : `✓ Updated to ${info.tag} - restart ccfg to use it`}
            </Text>
            {!phase.ok ? <Text wrap="wrap">{phase.text}</Text> : null}
          </Box>
        ) : null}
      </Box>
      {items.length ? (
        <Box marginTop={1}>
          <Menu items={items} onBack={onBack} cursorKey="update" reserved={reserved} />
        </Box>
      ) : null}
      {showNote ? <Hint>{note}</Hint> : null}
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
