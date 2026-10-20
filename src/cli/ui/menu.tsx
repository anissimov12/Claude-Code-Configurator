/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/ui/menu.tsx (the keyboard-navigable list and hint text) */

import { useEffect, useState, type ReactNode } from "react";
import { Box, Spacer, Text, useInput } from "ink";
import { Shine } from "./badge";
import { clampIndex, stickyCursor, useTerminal } from "./terminal";

export interface MenuItem {
  label: string;
  /** checkbox to the left of the label: [x] / [ ]; omitted when undefined */
  flag?: boolean;
  /** animated tag after the label, e.g. "(NEW)" / "(BETA)" */
  badge?: string;
  value?: ReactNode;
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
}: {
  items: MenuItem[];
  onBack?: () => void;
  isActive?: boolean;
  cursorKey?: string;
  reserved?: number;
  maxRows?: number;
  /** reports every cursor change; lets a list reorder itself under the cursor */
  onCursor?: (index: number) => void;
}) {
  const { rows, columns } = useTerminal();
  const len = items.length;

  const capacity = Math.max(1, maxRows ?? rows - reserved);
  const overflowing = len > capacity && capacity >= 3;
  const maxVisible = len <= capacity ? capacity : Math.max(1, capacity - (overflowing ? 2 : 0));
  const height = Math.max(1, Math.min(maxVisible, len || 1));

  const [view, setView] = useState(() => ({
    cursor: clampIndex(cursorKey ? (stickyCursor.get(cursorKey) ?? 0) : 0, len),
    start: 0,
  }));

  const cursor = clampIndex(view.cursor, len);
  // the parent may rebuild the list around the cursor (Model list "Change position");
  // onCursor is not a dependency: parents pass inline arrows
  useEffect(() => {
    onCursor?.(cursor);
  }, [cursor]);
  let start = Math.min(Math.max(view.start, 0), Math.max(0, len - height));
  if (cursor < start) start = cursor;
  else if (cursor >= start + height) start = cursor - height + 1;

  const move = (step: number, wrap = false) => {
    setView((v) => {
      const from = clampIndex(v.cursor, len);
      const to = wrap ? (((from + step) % len) + len) % len : clampIndex(from + step, len);
      let s = Math.min(Math.max(v.start, 0), Math.max(0, len - height));
      if (to < s) s = to;
      else if (to >= s + height) s = to - height + 1;
      if (cursorKey) stickyCursor.set(cursorKey, to);
      return { cursor: to, start: s };
    });
  };

  useInput(
    (input, key) => {
      if (!len) {
        if (key.escape || key.leftArrow) onBack?.();
        return;
      }
      const it = items[cursor];
      // key.meta is also true for Escape, and Escape arrives as input === "".
      const plain = !key.meta && !key.ctrl && input.length === 1;
      if (key.upArrow || (plain && input === "k")) move(-1, true);
      else if (key.downArrow || (plain && input === "j")) move(1, true);
      else if (key.home || (plain && input === "g")) move(-len);
      else if (key.end || (plain && input === "G")) move(len);
      else if (key.return) it?.onSelect();
      else if (key.rightArrow) (it?.onRight ?? it?.onSelect)?.();
      else if (key.leftArrow) (it?.onLeft ?? onBack)?.();
      else if (key.escape) onBack?.();
    },
    { isActive },
  );

  const labelWidth = Math.max(12, Math.min(40, columns - 20));

  return (
    <Box flexDirection="column">
      {overflowing && <Text dimColor>{start > 0 ? `↑ ${start} more` : " "}</Text>}
      {items.slice(start, start + height).map((it, i) => {
        const idx = start + i;
        const sel = idx === cursor;
        // unselected rows are muted grey; the cursor row stays bold and full-bright
        const muted = sel ? undefined : ROW_MUTED;
        return (
          <Box key={idx}>
            <Text bold={sel} color={muted}>
              {sel ? "❯ " : "  "}
            </Text>
            <Box width={labelWidth}>
              <Text bold={sel} color={muted} wrap="truncate-end">
                {it.flag !== undefined ? `${it.flag ? "[x]" : "[ ]"} ` : ""}
                {it.label}
                {it.badge ? ` ` : ""}
              </Text>
              {it.badge ? <Shine text={it.badge} /> : null}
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
            {cursor + 1}/{len}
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
