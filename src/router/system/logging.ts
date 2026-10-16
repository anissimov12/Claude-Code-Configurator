/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { LOG_FILE, ROUTER_DIR, SYSTEM_LOG_FILE } from "./paths";
import { str } from "./util";
import type { AnyObj } from "./types";

export function log(line: string) {
  try {
    mkdirSync(ROUTER_DIR, { recursive: true });
    if (existsSync(LOG_FILE) && statSync(LOG_FILE).size > 1_000_000)
      renameSync(LOG_FILE, LOG_FILE + ".old");
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
  } catch {}
}

export function logSystemPrompt(body: AnyObj, kind: string, tag: string) {
  try {
    const sys = body?.system;
    const blocks: string[] = Array.isArray(sys)
      ? sys.map((b) => (b?.type === "text" ? str(b.text) : "")).filter(Boolean)
      : typeof sys === "string" && sys
        ? [sys]
        : [];
    const full = blocks.join("\n\n");
    const tools: AnyObj[] = Array.isArray(body?.tools) ? body.tools : [];
    const sha = createHash("sha1").update(full).digest("hex").slice(0, 8);
    const bar = "=".repeat(100);

    let out = `${bar}\n${new Date().toISOString()} ${kind} ${tag} | chars=${full.length} | blocks=${blocks.length} | tools=${tools.length} | sha1=${sha}\n${bar}\n`;
    if (!blocks.length) out += "(no system prompt)\n";
    else if (blocks.length === 1) out += `${blocks[0]}\n`;
    else blocks.forEach((b, i) => (out += `--- system block ${i + 1}/${blocks.length} (${b.length} chars) ---\n${b}\n\n`));
    if (tools.length) {
      const names = tools.map((t) => str(t?.name ?? t?.type) || "?").join(", ");
      out += `\n--- tools (${tools.length}): ${names} ---\n`;
      for (const t of tools) {
        let json: string;
        try {
          json = JSON.stringify(t, null, 2);
        } catch {
          json = "(unserializable tool)";
        }
        out += `\n### tool: ${str(t?.name ?? t?.type) || "?"}\n${json}\n`;
      }
    } else out += "\n--- tools: none ---\n";
    out += "\n";

    mkdirSync(ROUTER_DIR, { recursive: true });
    if (existsSync(SYSTEM_LOG_FILE) && statSync(SYSTEM_LOG_FILE).size > 20_000_000)
      renameSync(SYSTEM_LOG_FILE, SYSTEM_LOG_FILE + ".old");
    appendFileSync(SYSTEM_LOG_FILE, out);
  } catch {}
}

export function readLog(n: number): string[] {
  try {
    return readFileSync(LOG_FILE, "utf8").split(/\r?\n/).filter(Boolean).slice(-Math.max(1, n));
  } catch {
    return [];
  }
}
