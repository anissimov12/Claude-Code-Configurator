import { str } from "../system/util";
import type { AnyObj } from "../system/types";
import { toolName } from "./parse";

/** drops disabled tools from a request (and a tool_choice that points at one) */
export function applyToolFilter(
  body: AnyObj,
  disabled: string[],
): { body: AnyObj; total: number; kept: number } {
  const tools: AnyObj[] = Array.isArray(body?.tools) ? body.tools : [];
  const same = { body, total: tools.length, kept: tools.length };
  if (!tools.length || !disabled.length) return same;
  const off = new Set(disabled);
  const keep = tools.filter((t) => !off.has(toolName(t)));
  if (keep.length === tools.length) return same;
  const next: AnyObj = { ...body, tools: keep };
  if (!keep.length) {
    delete next.tools;
    delete next.tool_choice;
  } else if (next.tool_choice?.type === "tool" && off.has(str(next.tool_choice.name))) delete next.tool_choice;
  return { body: next, total: tools.length, kept: keep.length };
}
