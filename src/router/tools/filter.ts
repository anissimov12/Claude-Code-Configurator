import { str } from "../system/util";
import type { AnyObj } from "../system/types";
import { isMcpPluginTool, toolName } from "./parse";

/** drops disabled tools from a request (and a tool_choice that points at one); ignoreMcp drops all mcp_/plugin_ tools */
export function applyToolFilter(
  body: AnyObj,
  disabled: string[],
  ignoreMcp = false,
): { body: AnyObj; total: number; kept: number } {
  const tools: AnyObj[] = Array.isArray(body?.tools) ? body.tools : [];
  const off = new Set(disabled);
  const isOff = (t: AnyObj) => {
    const n = toolName(t);
    return off.has(n) || (ignoreMcp && isMcpPluginTool(n));
  };
  const same = { body, total: tools.length, kept: tools.length };
  if (!tools.length || (!disabled.length && !ignoreMcp)) return same;
  const keep = tools.filter((t) => !isOff(t));
  if (keep.length === tools.length) return same;
  const next: AnyObj = { ...body, tools: keep };
  if (!keep.length) {
    delete next.tools;
    delete next.tool_choice;
  } else if (next.tool_choice?.type === "tool" && isOff(next.tool_choice)) delete next.tool_choice;
  return { body: next, total: tools.length, kept: keep.length };
}
