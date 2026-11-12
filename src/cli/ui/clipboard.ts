/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/ui/clipboard.ts (copy a text to the system clipboard) */

import { spawn } from "node:child_process";

const COMMANDS: Record<string, string[][]> = {
  win32: [["clip"]],
  darwin: [["pbcopy"]],
  linux: [ // not tested
    ["xclip", "-selection", "clipboard"],
    ["xsel", "--clipboard", "--input"],
    ["wl-copy"],
  ],
};

function run(argv: string[], text: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const p = spawn(argv[0]!, argv.slice(1), {
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
      });
      p.on("error", () => resolve(false));
      // the exit code decides: clip.exe may close the pipe before the write is done
      p.on("close", (code) => resolve(code === 0));
      p.stdin.on("error", () => {}); // a broken pipe must not crash the TUI
      p.stdin.end(text);
    } catch {
      resolve(false);
    }
  });
}

export async function copyToClipboard(text: string): Promise<boolean> {
  const cmds = COMMANDS[process.platform] ?? [];
  let ok = false;
  for (const argv of cmds) {
    if (ok) break;
    ok = await run(argv, text);
  }
  return ok;
}
