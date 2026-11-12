import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { ROUTER_DIR, SYSTEM_LOG_FILE, TOOLS_FILE } from "../system/paths";
import type { ImportResult } from "../system/types";
import type { ToolCatalog, ToolEntry, ToolInfo } from "./types";
import { isMcpPluginTool, isServerSearchTool, parseToolsFromLog } from "./parse";
import { KNOWN_TOOLS } from "./known";

export function loadToolsCatalog(): ToolCatalog {
  const out: ToolCatalog = {};
  try {
    const src = JSON.parse(readFileSync(TOOLS_FILE, "utf8"))?.tools;
    if (src && typeof src === "object")
      for (const [k, v] of Object.entries<any>(src))
        if (k) out[k] = { descChars: Number(v?.descChars) || 0, schemaChars: Number(v?.schemaChars) || 0 };
  } catch {}
  return out;
}

let toolsMem: ToolCatalog | null = null;

/** merges tools seen in a request into tools-catalog.json; writes only when something changed */
export function recordTools(list: ToolInfo[], fresh = false): number {
  if (!list.length) return 0;
  if (fresh || !toolsMem) toolsMem = loadToolsCatalog();
  let changed = 0;
  for (const t of list) {
    const cur = toolsMem[t.name];
    if (!cur || cur.descChars !== t.descChars || cur.schemaChars !== t.schemaChars) {
      toolsMem[t.name] = { descChars: t.descChars, schemaChars: t.schemaChars };
      changed++;
    }
  }
  if (changed)
    try {
      mkdirSync(ROUTER_DIR, { recursive: true });
      const tmp = TOOLS_FILE + ".tmp";
      writeFileSync(tmp, JSON.stringify({ updated: new Date().toISOString(), tools: toolsMem }, null, 2) + "\n");
      renameSync(tmp, TOOLS_FILE);
    } catch {}
  return changed;
}

/** seeds the catalog from system-prompts.log; never throws */
export function importToolsFromLog(): ImportResult {
  let text: string;
  try {
    if (!existsSync(SYSTEM_LOG_FILE)) return { ok: false, reason: "missing" };
    const st = statSync(SYSTEM_LOG_FILE);
    if (!st.isFile()) return { ok: false, reason: "unreadable", detail: "not a regular file" };
    if (st.size === 0) return { ok: false, reason: "empty" };
    // read only the tail: the log can reach ~20 MB
    const buf = readFileSync(SYSTEM_LOG_FILE);
    text = buf.subarray(Math.max(0, buf.length - 4_000_000)).toString("utf8");
  } catch (e) {
    return { ok: false, reason: "unreadable", detail: (e as Error).message };
  }
  if (!text.trim()) return { ok: false, reason: "empty" };

  let list: ToolInfo[];
  try {
    list = parseToolsFromLog(text); // corrupted/cut-off JSON is skipped inside, this is a second safety net
  } catch (e) {
    return { ok: false, reason: "unreadable", detail: (e as Error).message };
  }
  if (!list.length) return { ok: false, reason: "no-tools" };

  try {
    recordTools(list, true);
  } catch (e) {
    return { ok: false, reason: "unreadable", detail: (e as Error).message };
  }
  return { ok: true, count: list.length };
}

/** built-in list + everything seen + everything disabled (so a stale name can still be re-enabled) */
export function toolEntries(cat: ToolCatalog, disabled: string[]): ToolEntry[] {
  const order = Object.keys(KNOWN_TOOLS);
  const rank = (n: string) => {
    const i = order.indexOf(n);
    return i < 0 ? order.length : i;
  };
  // also drops an entry that an older version already wrote to tools-catalog.json / router.json
  const names = new Set([...order, ...Object.keys(cat), ...disabled]);
  return [...names]
    .filter((name) => !isServerSearchTool(name))
    .map((name): ToolEntry => {
      const k = KNOWN_TOOLS[name];
      const c = cat[name];
      return {
        name,
        group: k?.group ?? (isMcpPluginTool(name) ? (name.startsWith("plugin") ? "Plugin" : "MCP") : "Other"),
        hint: k?.hint ?? "",
        tokens: c ? Math.ceil((c.descChars + c.schemaChars) / 4) : 0,
        noDisable: k?.noDisable,
      };
    })
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

/** split the list into the recommended-for-disabling part and the "Disabling is not recommended" part */
export function toolSections(all: ToolEntry[]): { normal: ToolEntry[]; risky: ToolEntry[] } {
  const risky = all.filter((e) => e.noDisable);
  return { risky, normal: all.filter((e) => !e.noDisable) };
}
