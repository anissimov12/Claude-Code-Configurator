/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/ui/menu.tsx (the keyboard-navigable list and hint text) */

import { useEffect, useState, type ReactNode } from "react";
import { Box, Spacer, Text, useInput } from "ink";
import { Shine } from "./badge";
import { uiPrefs } from "./prefs";
import { clampIndex, stickyCursor, useTerminal } from "./terminal";

export interface MenuItem {
  label: string;
  /** checkbox to the left of the label: [x] / [ ]; omitted when undefined */
  flag?: boolean;
  /** animated tag after the label, e.g. "(NEW)" / "(BETA)" */
  badge?: string;
  value?: ReactNode;
  /** a dim group title above the row: it is not a choice, navigation skips over it */
  section?: boolean;
  onSelect: () => void;
  onLeft?: () => void;
  onRight?: () => void;
}

export function Menu({
  items,
  onBack,
  isActive = true,
  cursorKey,
  reserved = 6,
  maxRows,
  onCursor,
  onEscape,
}: {
  items: MenuItem[];
  onBack?: () => void;
  /** Esc only (← keeps onBack): the Welcome setup asks before leaving, ← walks a step back */
  onEscape?: () => void;
  isActive?: boolean;
  cursorKey?: string;
  reserved?: number;
  maxRows?: number;
  /** reports every cursor change; lets a list reorder itself under the cursor */
  onCursor?: (index: number) => void;
}) {
  const { rows, columns } = useTerminal();
  const len = items.length;
  /* section headers are titles, not choices: navigation walks only the selectable rows;
   * a menu without sections keeps the plain index behaviour it always had */
  const sel: number[] = items.flatMap((it, i) => (it.section ? [] : [i]));
  const selLen = Math.max(1, sel.length);

  const capacity = Math.max(1, maxRows ?? rows - reserved);
  const overflowing = len > capacity && capacity >= 3;
  const maxVisible = len <= capacity ? capacity : Math.max(1, capacity - (overflowing ? 2 : 0));
  const height = Math.max(1, Math.min(maxVisible, len || 1));

  const [view, setView] = useState(() => ({
    cursor: clampIndex(cursorKey ? (stickyCursor.get(cursorKey) ?? 0) : 0, selLen),
    start: 0,
  }));

  const cursor = clampIndex(view.cursor, selLen);
  // the parent may rebuild the list around the cursor (Model list "Change position");
  // onCursor is not a dependency: parents pass inline arrows
  useEffect(() => {
    onCursor?.(sel[cursor] ?? 0);
  }, [cursor]);
  let start = Math.min(Math.max(view.start, 0), Math.max(0, len - height));
  const at = sel[cursor] ?? 0;
  if (at < start) start = at;
  else if (at >= start + height) start = at - height + 1;
  /* a section header never scrolls away from its first row: the cursor cannot stop on a
   * header, so pulling it to the group's first item must not hide the title above it and
   * then claim "↑ 1 more" for something navigation can never reach. The pull goes up only
   * as far as the cursor's own row allows - pulling further would push the cursor out of
   * the window and the camera would stop following it across categories */
  const minStart = Math.max(0, at - height + 1);
  while (start > minStart && items[start - 1]?.section) start--;

  const move = (step: number, wrap = false) => {
    setView((v) => {
      const from = clampIndex(v.cursor, selLen);
      const to = wrap ? (((from + step) % selLen) + selLen) % selLen : clampIndex(from + step, selLen);
      let s = Math.min(Math.max(v.start, 0), Math.max(0, len - height));
      const pos = sel[to] ?? 0;
      if (pos < s) s = pos;
      else if (pos >= s + height) s = pos - height + 1;
      if (cursorKey) stickyCursor.set(cursorKey, to);
      return { cursor: to, start: s };
    });
  };

  useInput(
    (input, key) => {
      if (!len) {
        if (key.escape) (onEscape ?? onBack)?.();
        else if (key.leftArrow) onBack?.();
        return;
      }
      const it = items[sel[cursor] ?? 0];
      // key.meta is also true for Escape, and Escape arrives as input === "".
      const plain = !key.meta && !key.ctrl && input.length === 1;
      if (key.upArrow || (plain && input === "k")) move(-1, true);
      else if (key.downArrow || (plain && input === "j")) move(1, true);
      else if (key.home || (plain && input === "g")) move(-selLen);
      else if (key.end || (plain && input === "G")) move(selLen);
      else if (key.return) it?.onSelect();
      else if (key.rightArrow) (it?.onRight ?? it?.onSelect)?.();
      else if (key.leftArrow) (it?.onLeft ?? onBack)?.();
      else if (key.escape) (onEscape ?? onBack)?.();
    },
    { isActive },
  );

  const labelWidth = Math.max(12, Math.min(40, columns - 20));

  return (
    <Box flexDirection="column">
      {/* no phantom blank row: the "↑ N more" line exists only while something is really above */}
      {overflowing && start > 0 && <Text dimColor>↑ {start} more</Text>}
      {items.slice(start, start + height).map((it, i) => {
        const idx = start + i;
        if (it.section) {
          // a title, not a choice: indented under the cursor column, no checkbox, no ❯
          return (
            <Box key={idx}>
              <Text dimColor>{`  ${it.label}`}</Text>
            </Box>
          );
        }
        const on = sel.indexOf(idx) === cursor;
        // unselected rows are muted grey; the cursor row stays bold and full-bright
        const muted = on ? undefined : ROW_MUTED;
        return (
          <Box key={idx}>
            <Text bold={on} color={muted}>
              {on ? "❯ " : "  "}
            </Text>
            {/* the fixed width only lines values up: a row without one keeps a long badge whole */}
            <Box width={it.value === undefined ? undefined : labelWidth}>
              <Text bold={on} color={muted} wrap="truncate-end">
                {it.flag !== undefined ? `${it.flag ? "[x]" : "[ ]"} ` : ""}
                {it.label}
                {it.badge && !uiPrefs.disableBadges ? ` ` : ""}
              </Text>
              {it.badge && !uiPrefs.disableBadges ? <Shine text={it.badge} /> : null}
            </Box>
            {it.value !== undefined && (
              <Text color={muted} wrap="truncate-end">
                {it.value}
              </Text>
            )}
          </Box>
        );
      })}
      {overflowing && (
        <Box>
          <Text dimColor>{start + height < len ? `↓ ${len - start - height} more` : " "}</Text>
          <Spacer />
          <Text dimColor>
            {cursor + 1}/{selLen}
          </Text>
        </Box>
      )}
    </Box>
  );
}

// unselected rows: a mild grey - darker than the cursor row, but much lighter than chalk.dim
const ROW_MUTED = "#a6a6a6";

export const Hint = ({ children }: { children: ReactNode }) => (
  <Box marginTop={1}>
    <Text dimColor>{children}</Text>
  </Box>
);

export const NAV_HINT = "↑↓/jk select · Home/End · →/Enter open · ←/Esc back";
export const EDIT_HINT = "Enter - confirm · Esc - cancel";
export const MOVE_HINT = "↑↓/jk move the model · Enter - apply position · Esc - cancel";
