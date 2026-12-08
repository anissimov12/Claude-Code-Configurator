/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/ui/terminal.ts (terminal size, sticky cursors, reserved chrome) */

import { createContext, useContext, useEffect, useState } from "react";
import { useStdout } from "ink";
import { uiPrefs } from "./prefs";

export const clampIndex = (i: number, len: number) =>
  len <= 0 ? 0 : Math.min(Math.max(i, 0), len - 1);

export const stickyCursor = new Map<string, number>();
export const testSize = { rows: 0, columns: 0 };

export function useTerminal(fallback = 24) {
  const { stdout } = useStdout();
  const [size, setSize] = useState(() => ({
    rows: stdout?.rows || fallback,
    columns: stdout?.columns || 80,
  }));

  useEffect(() => {
    if (!stdout?.on) return;
    const onResize = () =>
      setSize({ rows: stdout.rows || fallback, columns: stdout.columns || 80 });
    stdout.on("resize", onResize);
    onResize();
    return () => void stdout.off("resize", onResize);
  }, [stdout, fallback]);

  return {
    rows: testSize.rows || (size.rows > 0 ? size.rows : fallback),
    columns: testSize.columns || size.columns,
  };
}

export const textRows = (text: string, columns: number) =>
  Math.max(1, Math.ceil(text.length / Math.max(10, columns - 2))); // paddingX={1}

const SLACK = 1;
const LIST_FLOOR = 5;
const ROOMY_ROWS = 24;

export const sliceRows = (n: number, space: number) => {
  const show = space >= n ? n : Math.max(0, space - 1);
  return { show, more: n - show };
};

export const chromeFor = ({
  rows,
  columns,
  head,
  hint,
  note,
}: {
  rows: number;
  columns: number;
  head: number;
  hint: string;
  note?: string;
}) => {
  const hintRows = 1 + textRows(hint, columns); // the hint sits under its own blank
  if (uiPrefs.disableNotes) note = undefined; // Settings => TUI => Disable notes
  const noteRows = note ? 1 + textRows(note, columns) : 0;
  const room = rows - head;
  const showHint = room - hintRows >= LIST_FLOOR;
  const showNote =
    noteRows > 0 && rows >= ROOMY_ROWS && room - hintRows - noteRows >= LIST_FLOOR;
  return {
    showHint,
    showNote,
    reserved: head + (showHint ? hintRows : 0) + (showNote ? noteRows : 0) + SLACK,
  };
};

const ChromeContext = createContext(3);
export const useChrome = () => useContext(ChromeContext);
export { ChromeContext };
