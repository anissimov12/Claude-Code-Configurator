/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* scripts/build.ts (bun run build: the compiled binary bin/ccfg)
 *
 * `bun build --compile` takes --windows-icon only for a Windows target and refuses it for any other,
 * so a plain package.json script cannot carry the flag for everyone. This one adds icon.ico when the
 * build runs on Windows (the shipped bin/ccfg.exe); other hosts build without it. The release
 * workflow builds the Windows assets in a job of their own on a Windows runner: the flag does not work
 * when cross-compiling from Linux ("only available when compiling on Windows").
 * Extra arguments go to bun build as they are:  bun run build -- --minify */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fixExeIcon } from "./fix-icon";

const root = fileURLToPath(new URL("..", import.meta.url));
const icon = `${root}icon.ico`;
const withIcon = process.platform === "win32" && existsSync(icon);
if (process.platform === "win32" && !withIcon) console.warn("icon.ico not found - building without the icon");

const args = [
  "build",
  "--compile",
  ...(withIcon ? [`--windows-icon=${icon}`] : []),
  ...process.argv.slice(2),
  "src/core.tsx",
  "--outfile",
  "bin/ccfg",
];
const r = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
if (r.status === 0 && withIcon) {
  // bun leaves its stock icon group in the exe next to ours, and Explorer reads the stock one (see fix-icon.ts)
  try {
    console.log(`icon: ${fixExeIcon(`${root}bin/ccfg.exe`)}`);
  } catch (e) {
    console.warn(`icon: could not repair the exe's icon group - ${(e as Error).message}`);
  }
}
process.exit(r.status ?? 1);
