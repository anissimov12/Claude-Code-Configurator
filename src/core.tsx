#!/usr/bin/env bun

/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/core.tsx (main point on running program) */
import { render } from "ink";
import { App, FocusRing } from "./cli/app";
import { argv, CONFIG_PATH, loadConfig, type Json } from "./config";
import { runRouter } from "./router";


if (argv.includes("--router")) {
  // headless proxy: started hidden by the configurator / Windows autostart
  runRouter();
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
    <>
      <App initial={initial} />
      <FocusRing />
    </>,
    { maxFps: 60 },
  );
  void app.waitUntilExit();
}
