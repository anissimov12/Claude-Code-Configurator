/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/update.ts (update check against GitHub Releases + the update itself)

 * The check: one unauthenticated GET of the repo's releases; only published, non-prerelease releases whose tag
 * is exactly `vX.Y.Z` count, and the newest of them is compared with APP_VERSION numerically. The answer
 * is cached for CHECK_EVERY_MS in ~/.claude-config/update-check.json (GitHub allows 60 anonymous calls an
 * hour), a failed check (offline, rate limit) just says nothing. The request carries nothing about the
 * person: a generic User-Agent and the repo name. Settings -> TUI -> Ignore update switches all of it off.
 *
 * The update runs the way ccfg was installed (installKind):
 *   script - the install.ps1 / install.sh of THAT release (a release asset, pinned to its tag) is downloaded
 *            to a temp folder and run with CCFG_VERSION + CCFG_HOME set to the current install. It verifies
 *            the SHA256SUMS itself, and replaces the exe by renaming it, which a running exe allows.
 *   npm    - `npm install -g @myryafka/claude-config@X`. Windows locks a running exe, so there the command
 *            runs in a new window after ccfg has closed.
 *   manual - running from source or a build of the repo: nothing is touched, the person is told what to do. */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { APP_VERSION } from "../../config";
import { isWin, ROUTER_DIR, UPDATE_FILE } from "../../router";

export const REPO = "anissimov12/Claude-Code-Configurator";
export const NPM_PACKAGE = "@myryafka/claude-config";
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export type InstallKind = "script" | "npm" | "manual";
export interface UpdateInfo {
  tag: string; // "v0.5.2"
  version: string; // "0.5.2"
  url: string; // the release page
}

const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/** "v1.2.3" -> [1,2,3]; anything else (v1.2, v1.2.3-rc1, latest) -> null */
export function parseTag(tag: unknown): [number, number, number] | null {
  const m = typeof tag === "string" ? TAG.exec(tag) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** >0 when a is newer than b (both "X.Y.Z" or "vX.Y.Z"); 0 when equal or not comparable */
export function compareVersions(a: string, b: string): number {
  const x = parseTag(a.startsWith("v") ? a : `v${a}`);
  const y = parseTag(b.startsWith("v") ? b : `v${b}`);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

/** the newest published `vX.Y.Z` release of a GitHub releases list, or null */
export function newestRelease(list: unknown): UpdateInfo | null {
  if (!Array.isArray(list)) return null;
  let best: UpdateInfo | null = null;
  for (const r of list) {
    if (!r || typeof r !== "object" || r.draft === true || r.prerelease === true) continue;
    if (!parseTag(r.tag_name)) continue;
    if (!best || compareVersions(r.tag_name, best.tag) > 0)
      best = { tag: r.tag_name, version: r.tag_name.slice(1), url: `https://github.com/${REPO}/releases/tag/${r.tag_name}` };
  }
  return best;
}

/** a release newer than this build, or null (up to date, offline, nothing published) */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const newer = (i: UpdateInfo | null) => (i && compareVersions(i.tag, APP_VERSION) > 0 ? i : null);
  try {
    const c = JSON.parse(readFileSync(UPDATE_FILE, "utf8"));
    if (typeof c?.checkedAt === "number" && Date.now() - c.checkedAt < CHECK_EVERY_MS && Date.now() >= c.checkedAt)
      return newer(c.latest ? newestRelease([{ tag_name: c.latest }]) : null);
  } catch {}
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=20`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "ccfg" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const latest = newestRelease(await res.json());
    try {
      mkdirSync(ROUTER_DIR, { recursive: true });
      writeFileSync(UPDATE_FILE, JSON.stringify({ checkedAt: Date.now(), latest: latest?.tag ?? null }));
    } catch {}
    return newer(latest);
  } catch {
    return null;
  }
}

/** how this copy of ccfg got here (see the header) */
export function installKind(): InstallKind {
  const main = String((globalThis as any).Bun?.main ?? process.argv[1] ?? "");
  if (!/~BUN|\$bunfs/i.test(main)) return "manual"; // from source, under bun or node
  const exe = process.execPath.replace(/\\/g, "/");
  if (/\/node_modules\/@myryafka\/claude-config\//i.test(exe)) return "npm";
  const home = dirname(dirname(process.execPath));
  // the installer's layout: <home>/bin/ccfg[.exe] next to <home>/plugins - and not a build inside a repo checkout
  const laid = /^ccfg(\.exe)?$/i.test(basename(exe)) && basename(dirname(exe)).toLowerCase() === "bin";
  return laid && existsSync(join(home, "plugins")) && !existsSync(join(home, "package.json")) ? "script" : "manual";
}

/** the install folder the installer must write into: the one this exe sits in (<home>/bin/ccfg) */
export const installHome = () => dirname(dirname(process.execPath));

/** what the person would type by hand */
export function manualCommand(kind: InstallKind, info: UpdateInfo): string {
  if (kind === "npm") return `npm install -g ${NPM_PACKAGE}@${info.version}`;
  if (kind === "script")
    return isWin
      ? "irm https://raw.githubusercontent.com/" + REPO + "/master/scripts/install.ps1 | iex"
      : "curl -fsSL https://raw.githubusercontent.com/" + REPO + "/master/scripts/install.sh | sh";
  return "git pull   (a source checkout)  ·  bun run build   (rebuild the binary)";
}

export interface UpdateResult {
  ok: boolean;
  /** the last lines the updater printed, or the reason it did not run */
  text: string;
  /** npm on Windows: the update continues in its own window after ccfg exits */
  exitNow?: boolean;
}

const tail = (s: string, n = 6) =>
  s
    .split(/\r?\n/)
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").trimEnd())
    .filter(Boolean)
    .slice(-n)
    .join("\n");

/** run a child to its end with the output captured; `onLine` sees the latest line as it comes */
function run(cmd: string, args: string[], env: NodeJS.ProcessEnv, onLine?: (l: string) => void, shell = false): Promise<UpdateResult> {
  return new Promise((resolve) => {
    let out = "";
    let child;
    try {
      child = spawn(cmd, args, { env, shell, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      return resolve({ ok: false, text: (e as Error).message });
    }
    const timer = setTimeout(() => child.kill(), 5 * 60 * 1000);
    const feed = (b: Buffer) => {
      out += b.toString();
      const last = tail(out, 1);
      if (last) onLine?.(last);
    };
    child.stdout?.on("data", feed);
    child.stderr?.on("data", feed);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, text: e.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, text: tail(out) || (code === 0 ? "done" : `exit code ${code}`) });
    });
  });
}

/** Update ccfg the way it was installed. Never throws. */
export async function runUpdate(kind: InstallKind, info: UpdateInfo, onLine?: (l: string) => void): Promise<UpdateResult> {
  if (!parseTag(info.tag)) return { ok: false, text: `unexpected release tag: ${info.tag}` };
  if (kind === "manual") return { ok: false, text: manualCommand(kind, info) };

  if (kind === "npm") {
    const pkg = `${NPM_PACKAGE}@${info.version}`; // the version is X.Y.Z digits (parseTag), safe in a shell line
    if (!isWin) return run("npm", ["install", "-g", pkg], process.env, onLine);
    try {
      // a running ccfg.exe cannot be replaced: wait for this process to end, then run npm in its own window
      spawn(
        "cmd.exe",
        ["/d", "/s", "/c", `start "ccfg update" cmd /d /c "ping -n 4 127.0.0.1 >nul & npm install -g ${pkg} & echo. & pause"`],
        { detached: true, stdio: "ignore", windowsVerbatimArguments: true },
      ).unref();
      return { ok: true, text: `npm install -g ${pkg} continues in a new window`, exitNow: true };
    } catch (e) {
      return { ok: false, text: (e as Error).message };
    }
  }

  // script: the installer of the release itself, run from a temp folder
  const name = isWin ? "install.ps1" : "install.sh";
  const dir = mkdtempSync(join(tmpdir(), "ccfg-update-"));
  try {
    onLine?.(`downloading ${name} of ${info.tag}`);
    const res = await fetch(`https://github.com/${REPO}/releases/download/${info.tag}/${name}`, {
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return { ok: false, text: `cannot download ${name} of ${info.tag} (HTTP ${res.status})` };
    const body = await res.text();
    if (!body.trim() || body.length > 1_000_000) return { ok: false, text: `${name} of ${info.tag} looks wrong - nothing was run` };
    const file = join(dir, name);
    writeFileSync(file, body);
    const env = { ...process.env, CCFG_VERSION: info.version, CCFG_HOME: installHome() };
    return isWin
      ? await run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file], env, onLine)
      : await run("sh", [file], env, onLine);
  } catch (e) {
    return { ok: false, text: (e as Error).message };
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}
