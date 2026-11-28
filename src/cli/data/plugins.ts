/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/plugins.ts (ccfg's Extra marketplace: marketplace path resolution + claude CLI plumbing)

 * Everything here shells out to the `claude` CLI (v2.1.318+; its plugin subcommands, all with
 * --json machine output). ccfg NEVER writes extraKnownMarketplaces/enabledPlugins by hand —
 * Claude Code owns those keys, and letting its CLI write them keeps settings.json,
 * known_marketplaces.json and installed_plugins.json consistent.
 *
 * A file marketplace reads its plugins LIVE from the source folder (claude plugin list shows
 * "readFromFolder"), so the marketplace source is the shipped plugins/ folder itself: in git it
 * is the repo root, in the npm install the folder holding bin/ccfg.exe. The folder is the single
 * installable plugin's home; uninstalling it removes Claude Code's copy of it, and removing the
 * last plugin also removes the marketplace declaration — the "create on add, destroy on remove,
 * no litter" contract, carried by Claude Code's own bookkeeping. */

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const MARKETPLACE = "ccfg";

/** plugins that changed their name: an install under the old one is migrated to the new (see migrateRenamed) */
export const RENAMED: Record<string, string> = { "context-counter": "statusline" };

/** The shipped plugins folder: <root>/plugins (source repo, npm package, exe next to its files).
 * Source runs locate it from this file's own folder (src/cli/data → the repo root), which works the
 * same under bun and Node and from any cwd. The compiled binary is located by its virtual-FS main
 * path (~BUN/$bunfs, see selfCommand) and sits in bin/, so its root is one up from the exe.
 * execPath is NOT a locator outside a compiled build: under Node it is node.exe in Program Files. */
export function pluginsRoot(): string {
  const main = String((globalThis as any).Bun?.main ?? process.argv[1] ?? "");
  if (/~BUN|\$bunfs/i.test(main)) return join(dirname(process.execPath), "..", "plugins");
  // this file lives at <root>/src/cli/data/plugins.ts in git and in the npm package alike
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "plugins");
}

export const marketplaceSource = (root = pluginsRoot()) =>
  join(root, ".claude-plugin", "marketplace.json");

/** The marketplace catalog (the plugins Extra offers): marketplace.json gives the names, each
 * plugin's own manifest the description and version (the marketplace entry is just a pointer). */
export function catalogPlugins(root = pluginsRoot()): { name: string; description: string; version: string }[] {
  try {
    const m = JSON.parse(readFileSync(marketplaceSource(root), "utf8")) as {
      plugins?: { name: string; source?: string }[];
    };
    return (m.plugins ?? []).map((p) => {
      let desc = "";
      let ver = "";
      try {
        const pj = JSON.parse(
          readFileSync(join(root, (p.source ?? `./${p.name}`).replace(/^\.\//, ""), ".claude-plugin", "plugin.json"), "utf8"),
        ) as { description?: string; version?: string };
        desc = pj.description ?? "";
        ver = pj.version ?? "";
      } catch {}
      return { name: p.name, description: desc, version: ver };
    });
  } catch {
    return [];
  }
}

/**
 * The marketplace path to hand Claude Code. A file source declared by absolute path stays valid
 * after `npm update` deletes the old package folder, so the re-pin (Extra marks such a plugin
 * "from an older ccfg folder"; switching it on re-adds the marketplace from this build's files —
 * it is user-triggered, not automatic) is what carries version updates — Claude Code's own
 * `marketplace update` cannot re-resolve a deleted path. git-checkout users keep working paths. */
export function declaredSourcePath(root = pluginsRoot()): string | null {
  try {
    const abs = marketplaceSource(root);
    return process.platform === "win32" ? abs : abs.replace(/\\/g, "/");
  } catch {
    return null;
  }
}

export type PluginState = {
  name: string;
  /** name@ccfg — the id every CLI call takes */
  id: string;
  description: string;
  installed: boolean;
  enabled: boolean;
  version: string;
  /** the plugin's source folder is present next to this ccfg build */
  available: boolean;
  /** a plugin exists in Claude Code's registry from an older marketplace path */
  stale: boolean;
};

type ListEntry = {
  id: string;
  version?: string;
  enabled?: boolean;
  installPath?: string;
  readFromFolder?: string;
};

const normPath = (p: string) => p.replace(/[\\/]+/g, "/").replace(/\/+$/, "").toLowerCase();

const parseJson = (out: string): unknown => {
  const t = out.trim();
  const i = t.search(/[\[{]/);
  if (i < 0) return null;
  try {
    return JSON.parse(t.slice(i));
  } catch {
    return null;
  }
};

/**
 * Is the Claude Code CLI reachable? Windows ships it as npm's claude.cmd shim: spawn without a
 * shell hits ENOENT for it (and EINVAL on the .cmd name itself since Node 18.20), so on Windows
 * every call runs through the shell as ONE command line we quote here — the DEP0190 warning case
 * (Node concatenating an args array under a shell) is exactly the unquoted-path case, and source
 * paths can carry spaces. The args are ccfg's own fixed verbs, plugin ids, and paths: never text
 * typed into a field, so the quoting is the whole contract. `where`/`which` are real exes.
 */
export async function claudeCliPresent(): Promise<boolean> {
  const r = await exec(process.platform === "win32" ? "where" : "which", ["claude"], false);
  return r.status === 0;
}

/* Every call is async: a blocking spawnSync froze the whole Ink loop for the ~0.3-1 s a `claude`
 * start takes (the main menu stuttered on launch, Extra lagged on every toggle). The children get
 * no stdin, so nothing can wait for a prompt, and a hung one is killed after CLI_TIMEOUT_MS. */
const CLI_TIMEOUT_MS = 60_000;
type Run = { error?: Error; status: number | null; stdout: string; stderr: string };

const exec = (cmd: string, args: string[], shell: boolean): Promise<Run> =>
  new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let done = false;
    const finish = (r: Run) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    const child = spawn(cmd, args, { windowsHide: true, shell, stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => {
      child.kill();
      finish({ error: new Error("timed out"), status: null, stdout, stderr });
    }, CLI_TIMEOUT_MS);
    child.stdout?.setEncoding("utf8").on("data", (d) => (stdout += d));
    child.stderr?.setEncoding("utf8").on("data", (d) => (stderr += d));
    child.on("error", (error) => finish({ error, status: null, stdout, stderr }));
    child.on("close", (status) => finish({ status, stdout, stderr }));
  });

const needsQuote = (a: string) => a === "" || /[\s"&<>|^()]/.test(a);
const quoted = (s: string) => `"${s.replace(/"/g, '""')}"`; // cmd.exe: a doubled quote inside

const runCli = (args: string[]): Promise<Run> =>
  process.platform === "win32"
    ? // npm's Windows shim is claude.cmd: a plain spawn hits ENOENT on the extensionless name (and
      // EINVAL on the .cmd itself since Node 18.20), so it runs through the shell. The DEP0190
      // warning is about unquoted args, which is why every spaced arg (a source path) is quoted.
      exec("claude", args.map((a) => (needsQuote(a) ? quoted(a) : a)), true)
    : exec("claude", args, false);

const NO_CLI = "the Claude Code CLI (claude) is not on PATH";

export type Probe = {
  ok: boolean;
  error?: string;
  catalog: { name: string; description: string; version: string }[];
  sourcePath: string | null;
  marketplaceAdded: boolean;
  cliInstalled: { id: string; version: string; enabled: boolean; readFromFolder: string }[];
  /** installed under a name this build renamed (context-counter → statusline) */
  legacy: { id: string; enabled: boolean; readFromFolder: string; renamedTo: string }[];
  plugins: PluginState[];
  /** at least one catalog plugin can be (re)installed from these files */
  installable: number;
};

/**
 * One `claude plugin list --json` pass + the catalog: the full Extra state. Runs at TUI start and
 * after every mutation; `claude plugin list` is ~0.3 s — fast enough for the main screen's badge
 * and the Extra screen. When `claude` is missing (CLI not in PATH) the probe is ok:false and the
 * Extra screen shows the reason instead of a menu.
 */
export async function probePlugins(root = pluginsRoot()): Promise<Probe> {
  const catalog = catalogPlugins(root);
  const sourcePath = declaredSourcePath(root);
  const base: Probe = {
    ok: false,
    catalog,
    sourcePath,
    marketplaceAdded: false,
    cliInstalled: [],
    legacy: [],
    plugins: [],
    installable: 0,
  };
  // the three child processes are independent: run them side by side, not one after another
  const [present, run, mkRun] = await Promise.all([
    claudeCliPresent(),
    runCli(["plugin", "list", "--json"]),
    cli(["plugin", "marketplace", "list", "--json"]),
  ]);
  if (!present) {
    base.error = NO_CLI;
    return base;
  }
  if (run.error || run.status !== 0) {
    base.error = `claude plugin list failed: ${(run.stdout || run.stderr || "").trim() || `exit ${run.status}`}`;
    return base;
  }
  const list = (parseJson(String(run.stdout)) as ListEntry[] | null) ?? [];
  const installed = list
    .filter((e) => (e.id ?? "").endsWith(`@${MARKETPLACE}`))
    .map((e) => ({
      id: e.id,
      version: e.version ?? "",
      enabled: e.enabled === true,
      readFromFolder: e.readFromFolder ?? "",
    }));
  // the marketplace declaration is its own registry fact: plugin list proves it only indirectly
  const mks = mkRun.json as { name: string }[] | null; // stdout only: stderr warnings must not break the parse
  const added = Array.isArray(mks) && mks.some((x) => x.name === MARKETPLACE);
  // readFromFolder names each plugin's own source folder (under root) — a different path is a
  // marketplace this build no longer owns (an npm update deleted the folder it declared)
  const plugins: PluginState[] = catalog.map((c) => {
    const id = `${c.name}@${MARKETPLACE}`;
    const rec = installed.find((x) => x.id === id);
    const available = existsSync(join(root, c.name));
    const stale =
      !!rec && !!rec.readFromFolder && normPath(rec.readFromFolder) !== normPath(join(root, c.name));
    return { name: c.name, id, description: c.description, installed: !!rec, enabled: !!rec?.enabled, version: rec?.version ?? c.version, available, stale };
  });
  const legacy = installed
    .map((x) => ({ ...x, name: x.id.replace(/@.*$/, "") }))
    .filter((x) => RENAMED[x.name] && !catalog.some((c) => c.name === x.name))
    .map((x) => ({ id: x.id, enabled: x.enabled, readFromFolder: x.readFromFolder, renamedTo: RENAMED[x.name]! }));
  return {
    ...base,
    ok: true,
    marketplaceAdded: added,
    cliInstalled: installed,
    legacy,
    plugins,
    installable: plugins.filter((p) => p.available).length,
  };
}

/** `claude plugin …` with the flags Extra uses; the --json line lands in `json`, human text in `text` */
async function cli(args: string[]): Promise<{ ok: boolean; json: any | null; text: string }> {
  const run = await runCli(args);
  if (run.error) {
    return {
      ok: false,
      json: null,
      text: (run.error as (Error & { code?: string })).code === "ENOENT" ? NO_CLI : run.error.message,
    };
  }
  const text = (String(run.stdout).trim() + (run.stderr ? ` ${String(run.stderr).trim()}` : "")).trim();
  const json = parseJson(String(run.stdout)) as any;
  return { ok: run.status === 0, json, text };
}

const outcome = (r: { ok: boolean; json: any; text: string }) =>
  r.ok && (r.json?.outcome === "ok" || r.json?.outcome === undefined);

const failText = (r: { ok: boolean; json: any; text: string }) =>
  r.json?.error ?? (r.text || "the Claude Code CLI refused");

/**
 * Ensure the marketplace is declared before an install (install --marketplace adds a source it
 * has not seen, same checks as marketplace add). The marketplace flag is not passed: the source
 * is a plain local folder, so no confirmation prompt can hang a non-TTY spawn.
 */
export async function addMarketplace(sourcePath: string): Promise<{ ok: boolean; text: string }> {
  const r = await cli(["plugin", "marketplace", "add", sourcePath, "--json"]);
  return { ok: outcome(r), text: failText(r) };
}

export async function installPlugin(id: string, sourcePath: string): Promise<{ ok: boolean; text: string }> {
  // bare name + --marketplace: id+source together is "name the marketplace twice". --marketplace
  // adds a source Claude Code has not seen yet, so this one call covers the fresh-install case.
  const r = await cli(["plugin", "install", id.replace(/@.*$/, ""), "--marketplace", sourcePath, "--json", "-y"]);
  return { ok: outcome(r), text: failText(r) };
}

export async function togglePlugin(id: string, enable: boolean): Promise<{ ok: boolean; text: string }> {
  const r = await cli(["plugin", enable ? "enable" : "disable", id, "--json"]);
  return { ok: outcome(r), text: failText(r) };
}

/**
 * Re-point the marketplace at THIS build's folder: an `npm update` deletes the folder a previous
 * install declared, so the registry's declaration (and every plugin installed from it) is stale.
 * The remove goes first — its failure only means the marketplace is not declared at all, which the
 * add below fixes. Claude Code re-reads plugins live from the new path; the install re-binds.
 */
export async function reinstallMarketplace(sourcePath: string): Promise<{ ok: boolean; text: string }> {
  await cli(["plugin", "marketplace", "remove", MARKETPLACE, "--json"]); // stale path: drop it, whatever it says
  return addMarketplace(sourcePath);
}

/** uninstall the plugin; when it is the marketplace's last one, the declaration goes too */
export async function removePlugin(id: string, lastOfMarketplace: boolean): Promise<{ ok: boolean; text: string; removedMarketplace: boolean }> {
  const r = await cli(["plugin", "uninstall", id, "--json", "-y"]);
  if (!outcome(r)) return { ok: false, text: failText(r), removedMarketplace: false };
  if (!lastOfMarketplace) return { ok: true, text: "", removedMarketplace: false };
  const m = await cli(["plugin", "marketplace", "remove", MARKETPLACE, "--json"]);
  // the plugin is already gone: a failed marketplace removal is a warning, not a failed delete
  return outcome(m)
    ? { ok: true, text: "", removedMarketplace: true }
    : { ok: true, text: `marketplace not removed: ${failText(m)}`, removedMarketplace: false };
}

/**
 * A plugin this build renamed (context-counter → statusline) stays installed under its old name,
 * pointing at a folder that no longer exists. Uninstall it and, when it was on, install the new
 * one in its place (re-adding the marketplace first when the old registry path is not this
 * build's). The marketplace declaration is never removed here: the new plugin needs it.
 */
export async function migrateRenamed(
  probe: Probe,
  sourcePath: string,
  root = pluginsRoot(),
): Promise<{ ok: boolean; text: string }> {
  const notes: string[] = [];
  for (const old of probe.legacy) {
    const name = old.id.replace(/@.*$/, "");
    const r = await removePlugin(old.id, false);
    if (!r.ok) return { ok: false, text: `${name}: ${r.text}` };
    const target = probe.catalog.find((c) => c.name === old.renamedTo);
    const present = probe.cliInstalled.some((x) => x.id === `${old.renamedTo}@${MARKETPLACE}`);
    if (!old.enabled || !target || present) {
      notes.push(`${name} removed (renamed to ${old.renamedTo})`);
      continue;
    }
    const stale = !old.readFromFolder || normPath(old.readFromFolder) !== normPath(join(root, name));
    if (stale && probe.marketplaceAdded) {
      const rp = await reinstallMarketplace(sourcePath);
      if (!rp.ok) return { ok: false, text: `${name}: marketplace re-add failed: ${rp.text}` };
    }
    const ri = await installPlugin(`${old.renamedTo}@${MARKETPLACE}`, sourcePath);
    if (!ri.ok) return { ok: false, text: `${old.renamedTo}: ${ri.text}` };
    notes.push(`${name} → ${old.renamedTo}`);
  }
  return { ok: true, text: notes.join(", ") };
}
