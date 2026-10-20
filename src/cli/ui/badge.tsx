/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/ui/badge.tsx (animated (NEW)/(BETA)) */

import { useEffect, useState } from "react";
import { Text } from "ink";

const STEP_MS = 90; // one sweep column per tick
const PAUSE_TICKS = Math.round(1000 / STEP_MS); // rest ~1s after the sheen leaves the right edge
const DIM = 0x6f; // quiet grey
const BRIGHT = 0xf2; // the highlight of the sweep
const REST = 0.35; // grey during the pause (0..1 mix)

const grey = (t: number) => {
  const x = Math.round(DIM + (BRIGHT - DIM) * Math.min(1, Math.max(0, t)));
  const s = x.toString(16).padStart(2, "0");
  return `#${s}${s}${s}`;
};

export function Shine({ text }: { text: string }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), STEP_MS);
    return () => clearInterval(id);
  }, []);

  const chars = [...text];
  const sweep = chars.length + 2; // the highlight leaves a little past the right edge
  const cycle = sweep + PAUSE_TICKS;
  const p = tick % cycle;
  const moving = p < sweep;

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
