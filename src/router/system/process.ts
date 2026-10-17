/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP_ID, PID_FILE, ROUTER_DIR, VBS_FILE } from "./paths";
import { log } from "./logging";
import { routerUrl } from "./config";
import type { AnyObj, RouterConfig } from "./types";

export const isWin = process.platform === "win32";
export const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const RUN_NAME = "ClaudeConfigRouter";
export const WSCRIPT = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wscript.exe");
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** command that starts this very program in router mode (compiled .exe, `bun script`, or `node bin/ccfg.mjs`) */
export function selfCommand(): string[] {
  // on Node there is no Bun.main - fall back to the entry script (process.argv[1])
  const main = String((globalThis as any).Bun?.main ?? process.argv[1] ?? "");
  const compiled = /~BUN|\$bunfs/i.test(main);
  return compiled || !main ? [process.execPath, "--router"] : [process.execPath, main, "--router"];
}

export const quoted = (args: string[]) => args.map((a) => `"${a}"`).join(" ");

// wscript with window style 0 = no window at all, not even a flash
export function writeLauncher(): string {
  mkdirSync(ROUTER_DIR, { recursive: true });
  const vbs =
    `Set sh = CreateObject("WScript.Shell")\r\n` +
    `sh.Run "${quoted(selfCommand()).replace(/"/g, '""')}", 0, False\r\n`;
  // UTF-16 + BOM: profile paths with Cyrillic etc. survive
  writeFileSync(VBS_FILE, "\ufeff" + vbs, "utf16le");
  return VBS_FILE;
}

export function autostartInstalled(): boolean {
  if (!isWin) return false;
  try {
    return spawnSync("reg", ["query", RUN_KEY, "/v", RUN_NAME], { windowsHide: true }).status === 0;
  } catch {
    return false;
  }
}

export function installAutostart(): boolean {
  if (!isWin) return false;
  try {
    const value = existsSync(WSCRIPT)
      ? `"${WSCRIPT}" //B //Nologo "${writeLauncher()}"`
      : quoted(selfCommand());
    return (
      spawnSync(
        "reg",
        ["add", RUN_KEY, "/v", RUN_NAME, "/t", "REG_SZ", "/d", value, "/f"],
        { windowsHide: true },
      ).status === 0
    );
  } catch {
    return false;
  }
}

export function removeAutostart() {
  if (!isWin) return;
  try {
    spawnSync("reg", ["delete", RUN_KEY, "/v", RUN_NAME, "/f"], { windowsHide: true });
    if (existsSync(VBS_FILE)) unlinkSync(VBS_FILE);
  } catch {}
}

export async function routerHealth(port: number): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) });
    return ((await r.json()) as AnyObj)?.app === APP_ID;
  } catch {
    return false;
  }
}

export async function startRouter(cfg: RouterConfig): Promise<boolean> {
  if (await routerHealth(cfg.port)) return true;
  try {
    if (isWin && existsSync(WSCRIPT)) {
      spawn(WSCRIPT, ["//B", "//Nologo", writeLauncher()], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }).unref();
    } else {
      const [cmd, ...args] = selfCommand();
      spawn(cmd!, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
    }
  } catch (e) {
    log(`start failed: ${(e as Error).message}`);
    return false;
  }
  for (let i = 0; i < 25; i++) {
    await sleep(200);
    if (await routerHealth(cfg.port)) return true;
  }
  return false;
}

export async function stopRouter(cfg: RouterConfig): Promise<void> {
  if (!(await routerHealth(cfg.port))) return;
  try {
    await fetch(`${routerUrl(cfg)}/__shutdown`, {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.token}` },
      signal: AbortSignal.timeout(1500),
    });
  } catch {}
  for (let i = 0; i < 10; i++) {
    if (!(await routerHealth(cfg.port))) return;
    await sleep(200);
  }
  try {
    const pid = Number(readFileSync(PID_FILE, "utf8"));
    if (pid) process.kill(pid);
  } catch {}
}