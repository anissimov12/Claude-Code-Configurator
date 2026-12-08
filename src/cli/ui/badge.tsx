/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/ui/badge.tsx (animated (NEW)/(BETA)) */

import { useEffect, useState } from "react";
import { Text } from "ink";

const STEP_MS = 110; // one sweep column per tick
const SWEEPS = 2; // the sheen runs this many times after the screen opens, then the badge stays still
const REST_MS = 900; // quiet gap between two sweeps (no ticks, so no redraws)
const DIM = 0x6f; // quiet grey
const BRIGHT = 0xf2; // the highlight of the sweep
const REST = 0.35; // grey at rest (0..1 mix)

const grey = (t: number) => {
  const x = Math.round(DIM + (BRIGHT - DIM) * Math.min(1, Math.max(0, t)));
  const s = x.toString(16).padStart(2, "0");
  return `#${s}${s}${s}`;
};

export function Shine({ text }: { text: string }) {
  const chars = [...text];
  const sweep = chars.length + 2; // the highlight leaves a little past the right edge
  /* p = the sweep column, -1 = at rest. The state changes only while the sheen moves: every
   * change is a full-frame redraw of the TUI, so an endless animation made the screen flicker */
  const [p, setP] = useState(-1);
  useEffect(() => {
    let run = 0;
    let col = 0;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      if (col < sweep) {
        setP(col++);
        timer = setTimeout(step, STEP_MS);
      } else {
        setP(-1);
        if (++run < SWEEPS) {
          col = 0;
          timer = setTimeout(step, REST_MS);
        }
      }
    };
    timer = setTimeout(step, 300);
    return () => clearTimeout(timer);
  }, [sweep]);
  const moving = p >= 0;

  return (
    <Text bold>
      {chars.map((ch, i) => {
        // a sheen about one glyph wide, travelling from the left corner to the right
        const lit = moving ? Math.max(0, 1 - Math.abs(i - p) * 0.7) : 0;
        return (
          <Text key={i} color={grey(REST + (1 - REST) * lit)}>
            {ch}
          </Text>
        );
      })}
    </Text>
  );
}
