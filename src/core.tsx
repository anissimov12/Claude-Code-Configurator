#!/usr/bin/env bun

/* meow.. oh hi! */

/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/core.tsx (main point on running program) */
import { render } from "ink";
import { App } from "./cli/app";
import { argv, CONFIG_PATH, loadConfig, saveConfig, withLoginHelper, type Json } from "./config";
import { stripLegacyWindowEnv } from "./cli/data/router";
import { ensureDirs, loadRouter, migrateLegacyData, runRouter } from "./router";

/* one data folder (~/.ccfg, see router/system/paths.ts) with the data split into folders:
 * data/ (what the router learns), logs/ (the journals), runtime/ (the Windows helpers).
 * ensureDirs() makes them; migrateLegacyData() moves an older build's ~/.claude-config files
 * into their new homes once - best-effort, and a still-running older router keeps what it holds. */
ensureDirs();
migrateLegacyData();

if (argv.includes("--router")) {
  // headless proxy: started hidden by the configurator / Windows autostart
  runRouter();
} else if (argv.includes("--plugins-probe")) {
  // headless Extra diagnostic: the plugins folder THIS build locates and the registry's answer
  const { pluginsRoot, marketplaceSource, probePlugins } = await import("./cli/data/plugins");
  console.log(JSON.stringify({ root: pluginsRoot(), source: marketplaceSource(), probe: await probePlugins() }, null, 1));
} else {
  let initial: Json = {};
  try {
    initial = loadConfig();
  } catch (e) {
    console.error(
      `Failed to parse ${CONFIG_PATH}: ${(e as Error).message}\n` +
        "Fix the file by hand - the app will not overwrite anything.",
    );
    process.exit(1);
  }

  /* settings.json left by an older build can carry BOTH key paths at once, which is exactly what
   * Claude Code warns about on start-up (⚠ Both ANTHROPIC_AUTH_TOKEN and apiKeyHelper set).
   * When that conflict is there, re-applying ccfg's own single-path invariant fixes the file
   * without the user touching anything - only then, so an untouched config is never rewritten;
   * saveConfig keeps the usual .bak copy first. Every ccfg save (commit) applies the same rule.
   * A helper of another shape is the user's own command: withLoginHelper leaves it alone. */
  if (initial.apiKeyHelper !== undefined && initial.env?.ANTHROPIC_AUTH_TOKEN !== undefined) {
    const r = loadRouter();
    const fixed = withLoginHelper(initial, r.hideLogin, r);
    if (JSON.stringify(fixed) !== JSON.stringify(initial)) {
      saveConfig(fixed);
      initial = fixed;
      console.error(
        `Note: ${CONFIG_PATH} carried ANTHROPIC_AUTH_TOKEN and apiKeyHelper at the same time.\n` +
          "ccfg re-applied its single key path (a .bak copy was kept); restart Claude Code to take it.\n",
      );
    }
  }

  /* an older build wrote CLAUDE_CODE_MAX_CONTEXT_TOKENS / CLAUDE_CODE_DISABLE_1M_CONTEXT into
   * settings.json ("Context window declaration"). The declaration is gone (the router scales
   * usage against the real window itself, so it brought nothing), and a stale declaration would
   * keep overriding Claude Code's own window. Leftovers are cleared on launch and on every save. */
  const cleaned = stripLegacyWindowEnv(initial);
  if (JSON.stringify(cleaned) !== JSON.stringify(initial)) {
    saveConfig(cleaned);
    initial = cleaned;
    console.error(
      `Note: ${CONFIG_PATH} carried CLAUDE_CODE_MAX_CONTEXT_TOKENS / CLAUDE_CODE_DISABLE_1M_CONTEXT\n` +
        "left by an older ccfg build; the declaration is removed and the leftovers were cleared\n" +
        "(a .bak copy was kept); restart Claude Code to take it.\n",
    );
  }

  if (!process.stdin.isTTY) {
    console.error("An interactive terminal (TTY) is required.");
    process.exit(1);
  }

  process.on("uncaughtException", (e) => {
    console.error(e);
    process.exit(1);
  });
  const onSignal = () => process.exit(0);
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  const app = render(
    <App initial={initial} />,
    /* 60 -> 120 */
    { maxFps: 120 },
  );
  void app.waitUntilExit();
}
