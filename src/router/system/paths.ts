/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

/* ccfg's ONE data folder: ~/.ccfg - the same folder the installer puts bin/ and plugins/ into.
 * CCFG_DATA_DIR points it elsewhere (the tests do exactly that), so a run never touches the
 * real config. Everything lives under it, split into folders so the root stays a handful of
 * files instead of one solid sheet. */
export const CCFG_DIR = process.env.CCFG_DATA_DIR?.trim() || join(homedir(), ".ccfg");

/** what the router learns while it serves requests (probed windows, learned token factors,
 * the last system prompt, the tool catalog): its own files, never rewritten by a save */
export const DATA_DIR = join(CCFG_DIR, "data");
/** the logs (router journal, full system prompts) */
export const LOGS_DIR = join(CCFG_DIR, "logs");
/** the Windows-only helpers the router keeps: the tray script and the autostart launcher */
export const RUNTIME_DIR = join(CCFG_DIR, "runtime");

/** the router config (port, token, providers, webSearch, disabledTools, backup); holds API keys */
export const CFG_FILE = join(CCFG_DIR, "router.json");
export const LOG_FILE = join(LOGS_DIR, "router.log");
/** every system prompt Claude Code sends, in full (see logSystemPrompt) */
export const SYSTEM_LOG_FILE = join(LOGS_DIR, "system-prompts.log");
/** every tool Claude Code ever announced (name -> sizes); feeds the "Claude Tools Hooker" screen */
export const TOOLS_FILE = join(DATA_DIR, "tools-catalog.json");
export const PID_FILE = join(CCFG_DIR, "router.pid");
export const ACTIVE_FILE = join(DATA_DIR, "router.active"); // id of the provider the last chosen model belongs to
export const FACTORS_FILE = join(DATA_DIR, "tok-factors.json"); // learned chars→tokens factors (see network/context.ts)
/* what the router LEARNS while it serves requests lives in files of its own, not in router.json: the
 * configurator saves router.json whole from the snapshot it loaded, which used to wipe these, and
 * the router used to rewrite the file holding the API keys on every new prompt / probed window */
export const SEEN_PROMPT_FILE = join(DATA_DIR, "last-system-prompt.txt"); // the prompt Claude Code really sent (for the SP editor)
export const PROBED_FILE = join(DATA_DIR, "probed.json"); // provider id -> model -> context window the provider reported
export const TRAY_SCRIPT = join(RUNTIME_DIR, "tray.ps1"); // the Windows tray icon of the router (see system/tray.ts)
export const VBS_FILE = join(RUNTIME_DIR, "autostart.vbs");
export const APP_ID = "claude-config-router";
export const DEFAULT_PORT = 3456;
/** the last update check (see src/cli/data/update.ts): when it ran and the newest release it saw */
export const UPDATE_FILE = join(DATA_DIR, "update-check.json");

/** Claude Code's own settings.json (read-only here: the per-model autoCompactWindow lives in it).
 * CLAUDE_SETTINGS_FILE overrides it (tests); `--file <path>` is honoured like the configurator does. */
const fileArg = process.argv.indexOf("--file");
export const CLAUDE_SETTINGS_FILE =
  process.env.CLAUDE_SETTINGS_FILE?.trim() ||
  (fileArg >= 0 && process.argv[fileArg + 1]
    ? process.argv[fileArg + 1]!.replace(/^~/, homedir())
    : join(homedir(), ".claude", "settings.json"));

/** every folder the program writes into, in the order they are created */
export const DIRS = [CCFG_DIR, DATA_DIR, LOGS_DIR, RUNTIME_DIR];

/** the folder a file lives in (the mkdirSync of a write: no fixed list to forget) */
export const dirOf = (file: string) => dirname(file);

/** the previous good copy of a settings file (settings.json keeps one too, next to itself) */
export const bakOf = (file: string) => file + ".bak";

/** creates the data folders (once per run, then cheap: recursive mkdir on an existing folder) */
export function ensureDirs(): void {
  for (const d of DIRS) {
    try {
      mkdirSync(d, { recursive: true });
    } catch {}
  }
}

/** makes sure the folder a file is written to exists (call before any write of that file) */
export const ensureDirOf = (file: string): void => {
  try {
    mkdirSync(dirOf(file), { recursive: true });
  } catch {}
};

/* An older build kept everything in ~/.claude-config (and its learned data mixed into the same
 * folder). On the first start with this build those files are moved into ~/.ccfg, each file into
 * its new home; nothing is copied twice and nothing is deleted - a file the new folder already
 * holds stays where it is, so a re-run never clobbers newer data. The move is best-effort: a
 * file a still-running older router holds (Windows locks the files of a running exe) is left
 * behind and the program keeps working on whatever was moved. The old folder itself is left in
 * place - deleting a user's data is not something a start-up does on its own. */
const LEGACY_DIR = join(homedir(), ".claude-config");

/** every known file, its old path and its new one (a .bak copy follows its file, and the
 * rotating .old copies of the logs follow their log) */
function legacyPlan(): [string, string][] {
  const known: [string, string][] = [
    [CFG_FILE, "router.json"],
    [LOG_FILE, "router.log"],
    [SYSTEM_LOG_FILE, "system-prompts.log"],
    [TOOLS_FILE, "tools-catalog.json"],
    [ACTIVE_FILE, "router.active"],
    [FACTORS_FILE, "tok-factors.json"],
    [SEEN_PROMPT_FILE, "last-system-prompt.txt"],
    [PROBED_FILE, "probed.json"],
    [UPDATE_FILE, "update-check.json"],
    [TRAY_SCRIPT, "tray.ps1"],
    [VBS_FILE, "autostart.vbs"],
    // the plugins' settings: the old plugins read them from ~/.claude-config, the new ones from ~/.ccfg
    [join(CCFG_DIR, "statusline.json"), "statusline.json"],
    [join(CCFG_DIR, "autocontinue.json"), "autocontinue.json"],
  ];
  const out: [string, string][] = [];
  for (const [next, name] of known) {
    const old = join(LEGACY_DIR, name);
    if (old === next) continue; // CCFG_DATA_DIR pointed at the old folder itself
    out.push([old, next], [old + ".bak", next + ".bak"]);
  }
  for (const f of [LOG_FILE, SYSTEM_LOG_FILE])
    out.push([join(LEGACY_DIR, basename(f) + ".old"), f + ".old"]);
  return out;
}

/** moves the old folder's known files into their new homes; never throws. Returns how many moved. */
export function migrateLegacyData(): number {
  if (CCFG_DIR === LEGACY_DIR) return 0; // pointed at the old folder itself: nothing to do
  let moved = 0;
  try {
    for (const [old, next] of legacyPlan()) {
      try {
        if (!existsSync(old) || existsSync(next)) continue;
        ensureDirOf(next);
        renameSync(old, next); // same volume: a rename, cheap and atomic
        moved++;
      } catch {
        try {
          ensureDirOf(next);
          copyFileSync(old, next);
          unlinkSync(old);
          moved++;
        } catch {} // a held file (a running older router): leave it where it is
      }
    }
  } catch {}
  return moved;
}