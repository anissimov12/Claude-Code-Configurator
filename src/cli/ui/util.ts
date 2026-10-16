/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/ui/util.ts (small shared helpers) */

export const maskSecret = (s: string) =>
  s.length <= 8 ? "•".repeat(s.length) : `${s.slice(0, 4)}…${s.slice(-4)}`;
