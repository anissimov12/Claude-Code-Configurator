/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { PID_FILE, ROUTER_DIR } from "../system/paths";
import { loadRouter } from "../system/config";
import { log } from "../system/logging";
import { loadLastProvider } from "../network/models";
import { errorResponse, handleRequest } from "./handler";
import { listenNode } from "./node";

// the router handler speaks WHATWG Request/Response, so the same code runs on
// Bun (Bun.serve) and Node (node:http bridge). We just pick the host we run on.
const isBun = typeof (globalThis as any).Bun !== "undefined";

export function runRouter() {
  mkdirSync(ROUTER_DIR, { recursive: true });
  const cfg = loadRouter();
  loadLastProvider();

  process.on("uncaughtException", (e) => log(`uncaught: ${(e as Error)?.stack ?? e}`));
  process.on("unhandledRejection", (e) => log(`unhandled: ${(e as Error)?.stack ?? e}`));

  const dispatch = (req: Request) =>
    handleRequest(req).catch((e) => {
      log(`handler error: ${(e as Error).stack ?? e}`);
      return errorResponse(500, `Router error: ${(e as Error).message}`);
    });

  let started: string;
  try {
    if (isBun) {
      const Bun = (globalThis as any).Bun;
      Bun.serve({
        hostname: "127.0.0.1", // local only
        port: cfg.port,
        idleTimeout: 0, // reasoning models may stay silent for minutes
        fetch: dispatch,
      });
      started = "Bun";
    } else {
      const server = listenNode(cfg.port, dispatch);
      server.on("error", (e: Error) => {
        log(`cannot listen on :${cfg.port} - ${e.message} (already running?)`);
        process.exit(1);
      });
      server.listen(cfg.port, "127.0.0.1");
      started = "Node";
    }
  } catch (e) {
    log(`cannot listen on :${cfg.port} - ${(e as Error).message} (already running?)`);
    process.exit(1);
  }

  writeFileSync(PID_FILE, String(process.pid));
  const bye = () => {
    try {
      unlinkSync(PID_FILE);
    } catch {}
  };
  process.on("exit", bye);
  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
  log(`router listening on 127.0.0.1:${cfg.port} (pid ${process.pid}) [${started}]`);
}
