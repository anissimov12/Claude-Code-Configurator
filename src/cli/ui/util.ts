/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/ui/util.ts (small shared helpers) */

export const maskSecret = (s: string) =>
  s.length <= 8 ? "•".repeat(s.length) : `${s.slice(0, 4)}…${s.slice(-4)}`;

/** For a polling setState: keeps the previous object when the fresh read is deep-equal, so an
 *  unchanged file does not cost a re-render (and a full-frame redraw) every poll. */
export const keepIfSame = <T,>(prev: T, next: T): T =>
  JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
