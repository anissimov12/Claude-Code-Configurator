import { str } from "../system/util";
import type { ToolInfo } from "./types";

export const toolName = (t: any) => str(t?.name ?? t?.type).trim();

/**
 * Anthropic server-side search tool (`web_search_20250305`, name "web_search") of Claude Code's
 * nested WebSearch call. It is not a tool the model can be given or denied, so it never belongs
 * in the catalog or the "Claude Tools Enable" list (the real tool there is "WebSearch").
 */
export const isServerSearchTool = (name: string, t?: any) =>
  name === "web_search" || /^web_search/i.test(str(t?.type));

export const isMcpPluginTool = (name: string) => /^(mcp_|plugin_)/i.test(name.trim());

/** one tool definition of an Anthropic request -> name + sizes */
export function parseTool(t: any): ToolInfo | null {
  const name = toolName(t);
  if (!name || isServerSearchTool(name, t)) return null;
  let schemaChars = 0;
  try {
    schemaChars = JSON.stringify(t?.input_schema ?? {}).length;
  } catch {}
  return { name, descChars: str(t?.description).length, schemaChars };
}

/** body.tools of a /v1/messages request -> unique tool infos */
export function parseTools(tools: unknown): ToolInfo[] {
  const out = new Map<string, ToolInfo>();
  if (Array.isArray(tools))
    for (const t of tools) {
      const info = parseTool(t);
      if (info) out.set(info.name, info);
    }
  return [...out.values()];
}

/** index of the "}" that closes the object opened at s[from], string/escape aware; -1 if cut off */
export function jsonEnd(s: string, from: number): number {
  let depth = 0;
  let inStr = false;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

export function parseToolsFromLog(text: string): ToolInfo[] {
  const out = new Map<string, ToolInfo>();
  if (!text) return [];
  const re = /^### tool: (.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const from = m.index + m[0].length;
    const start = text.indexOf("{", from);
    if (start < 0) break;
    if (text.slice(from, start).trim()) continue; // not followed by JSON
    const end = jsonEnd(text, start);
    if (end < 0) break; // cut off at the end of the file
    try {
      const info = parseTool(JSON.parse(text.slice(start, end + 1)));
      if (info) out.set(info.name, info);
    } catch {}
    re.lastIndex = Math.max(end, from);
  }
  return [...out.values()];
}
