/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/changelog.tsx (read-only: version history, scrollable; long notes wrap onto
 * the next terminal row instead of being cut off with "…") */

import { useState } from "react";
import { Box, Spacer, Text, useInput } from "ink";
import { CHANGELOG } from "../../config";
import { Hint } from "../ui/menu";
import { chromeFor, useChrome, useTerminal } from "../ui/terminal";

type Line = { text: string; head: boolean };

/** split a text into terminal-width segments, breaking at a space when there is one near the
 * edge - this is what wrap="wrap" would do, counted up front so the scroll window is exact */
function wrapLine(text: string, w: number): string[] {
  if (w <= 0) return [text];
  const out: string[] = [];
  let s = 0;
  while (text.length - s > w) {
    let e = s + w;
    const sp = text.lastIndexOf(" ", e - 1);
    if (sp > s) e = sp + 1; // keep a whole word on the previous row
    out.push(text.slice(s, e).trimEnd());
    s = e;
  }
  out.push(text.slice(s));
  return out;
}

export function ChangelogScreen({ onBack }: { onBack: () => void }) {
  const { rows, columns } = useTerminal();
  const hint = "↑↓/jk scroll · Home/End · ←/Esc back";
  const { reserved, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 2, // the title and the blank under it
    hint,
  });
  const W = Math.max(10, columns - 2); // the app frame is paddingX={1}

  const lines: Line[] = CHANGELOG.flatMap((c) => [
    { text: `v${c.ver}`, head: true },
    ...c.notes.map((n) => ({ text: `· ${n}`, head: false })),
    { text: "", head: false },
  ]);
  const segs: Line[] = lines.flatMap((l) =>
    l.text === "" ? [{ text: "", head: false }] : wrapLine(l.text, W).map((t) => ({ text: t, head: l.head })),
  );

  const window = Math.max(1, rows - reserved);
  const [top, setTop] = useState(0);
  const maxTop = Math.max(0, segs.length - window);
  const clamp = (i: number) => Math.min(Math.max(i, 0), maxTop);

  useInput((input, key) => {
    const plain = !key.meta && !key.ctrl && input.length === 1;
    if (key.upArrow || (plain && input === "k")) setTop((t) => clamp(t - 1));
    else if (key.downArrow || (plain && input === "j")) setTop((t) => clamp(t + 1));
    else if (key.home || (plain && input === "g")) setTop(0);
    else if (key.end || (plain && input === "G")) setTop(maxTop);
    else onBack();
  });

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Changelog
      </Text>
      <Box marginTop={1} flexDirection="column">
        {segs.slice(top, top + window - (top < maxTop ? 1 : 0)).map((l, i) =>
          l.text === "" ? (
            <Text key={i}> </Text>
          ) : (
            <Text key={i} bold={l.head}>
              {l.text}
            </Text>
          ),
        )}
        {top < maxTop && (
          <Box>
            <Spacer />
            <Text dimColor>
              {top + 1}-{Math.min(top + window - 1, segs.length)}/{segs.length}
            </Text>
          </Box>
        )}
      </Box>
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
