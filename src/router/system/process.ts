/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { APP_ID, PID_FILE, ROUTER_DIR, VBS_FILE } from "./paths";
import { log } from "./logging";
import { routerUrl } from "./config";
import type { AnyObj, RouterConfig } from "./types";

export const isWin = process.platform === "win32";
export const isLinux = process.platform === "linux";
/** is there an autostart mechanism for this OS (Windows: Registry Run, Linux: XDG autostart) */
export const autostartSupported = isWin || isLinux;
/* Linux desktop autostart: an XDG entry in the user's own config dir - no root, no systemd. GNOME,
 * KDE, XFCE, Cinnamon, MATE and LXQt all run ~/.config/autostart/*.desktop at login. */
export const XDG_AUTOSTART_FILE = join(
  process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
  "autostart",
  "claude-config-router.desktop",
);
export const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const RUN_NAME = "ClaudeConfigRouter";
export const WSCRIPT = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wscript.exe");
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A loader specifier as a file URL. `--import tsx` resolves the package from the CURRENT
 * process's module context; the child we spawn may start in a different cwd, where the bare
 * name `tsx` does not resolve. Turning the specifier into an absolute file URL makes the
 * re-spawned router load the same loader no matter what cwd it inherits from.
 */
function absolutizeLoader(spec: string): string {
  if (!spec || /^[a-z]+:\/\//i.test(spec) || isAbsolute(spec)) return spec;
  try {
    return new URL(import.meta.resolve(spec)).toString(); // Node 20.6+: ESM-accurate
  } catch {}
  try {
    // older Node: locate the package through its always-exported package.json
    const pkg = createRequire(import.meta.url).resolve(`${spec.split("/")[0]}/package.json`);
    const dir = dirname(pkg);
    // the loaders we actually run under (tsx): map its known entry files, cwd-independent
    if (spec === "tsx") return pathToFileURL(join(dir, "dist", "loader.mjs")).toString();
    if (spec === "tsx/cjs") return pathToFileURL(join(dir, "dist", "cjs", "index.cjs")).toString();
    return pathToFileURL(createRequire(pkg).resolve(spec)).toString();
  } catch {
    return spec; // leave it as-is: the child resolves it from its own cwd
  }
}

/**
 * The command that re-spawns THIS program as the headless router. A source run under Node
 * needs the same loader flags the parent was started with (`node --import tsx src/core.tsx`):
 * spawn does not inherit process.execArgv, so without them the child hits
 * ERR_UNKNOWN_FILE_EXTENSION ".tsx" and dies before it can listen. Bun runs .tsx directly and
 * the compiled binary carries its own loader, so for those the flags array is already empty
 * and nothing extra is added.
 */
export function selfCommand(): string[] {
  const main = String((globalThis as any).Bun?.main ?? process.argv[1] ?? "");
  const compiled = /~BUN|\$bunfs/i.test(main);
  if (compiled || !main) return [process.execPath, "--router"];
  const flags: string[] = [];
  const argv = process.execArgv;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--import" || a === "-r" || a === "--require") {
      flags.push(a, absolutizeLoader(argv[++i] ?? ""));
    } else if (a.startsWith("--import=")) {
      flags.push(`--import=${absolutizeLoader(a.slice(9))}`);
    } else if (a.startsWith("--require=")) {
      flags.push(`--require=${absolutizeLoader(a.slice(10))}`);
    } else if (a.startsWith("-r=")) {
      flags.push(`-r=${absolutizeLoader(a.slice(3))}`);
    } else {
      flags.push(a);
    }
  }
  return [process.execPath, ...flags, main, "--router"];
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

/* Exec= field: each argument in double quotes, with \ " ` $ backslash-escaped and % doubled
 * (desktop-entry spec) - paths with spaces survive, and nothing is expanded by a shell */
const desktopExec = (args: string[]) =>
  args
    .map((a) => `"${a.replace(/[\\"`$]/g, (m) => "\\" + m).replace(/%/g, "%%")}"`)
    .join(" ");

function writeDesktopEntry(): boolean {
  mkdirSync(dirname(XDG_AUTOSTART_FILE), { recursive: true });
  writeFileSync(
    XDG_AUTOSTART_FILE,
    [
      "[Desktop Entry]",
      "Type=Application",
      "Name=Claude Config Router",
      "Comment=Local Anthropic -> OpenAI router for Claude Code (headless)",
      `Exec=${desktopExec(selfCommand())}`,
      "Terminal=false",
      "NoDisplay=true",
      "X-GNOME-Autostart-enabled=true",
      "",
    ].join("\n"),
  );
  return true;
}

export function autostartInstalled(): boolean {
  if (isLinux) return existsSync(XDG_AUTOSTART_FILE);
  if (!isWin) return false;
  try {
    return spawnSync("reg", ["query", RUN_KEY, "/v", RUN_NAME], { windowsHide: true }).status === 0;
  } catch {
    return false;
  }
}

export function installAutostart(): boolean {
  if (isLinux) {
    try {
      return writeDesktopEntry();
    } catch {
      return false;
    }
  }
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
  if (isLinux) {
    try {
      if (existsSync(XDG_AUTOSTART_FILE)) unlinkSync(XDG_AUTOSTART_FILE);
    } catch {}
    return;
  }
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
  // 12 s: a cold start on a slow disk is normal, 5 s made it look like "Router did not start"
  for (let i = 0; i < 60; i++) {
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
    // a stale pid file naming THIS process must not kill the configurator itself
    if (pid && pid !== process.pid) process.kill(pid);
  } catch {}
}