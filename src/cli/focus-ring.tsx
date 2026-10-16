/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/focus-ring.tsx (the little "Made by …" that shows up on a secret key sequence) */

import { useEffect, useRef, useState } from "react";
import { Box, Text, useInput, useStdout } from "ink";

const k = [45, 47, 42, 45];
const d = [26, 12, 2, 14, 22, 19, 27, 22];

const r = () => String.fromCharCode(...d.map((c, i) => c ^ k[i % k.length] ^ 0x5a));

export const useFocusRing = () => {
  const buf = useRef<number[]>([]);
  const [on, setOn] = useState(false);

  useInput((input) => {
    if (input.length !== 1) return;
    buf.current = [...buf.current, input.charCodeAt(0)].slice(-k.length);
    if (buf.current.length === k.length && buf.current.every((c, i) => c === k[i])) {
      buf.current = [];
      setOn(true);
    }
  });

  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => setOn(false), 3000);
    return () => clearTimeout(t);
  }, [on]);

  return on;
};

export const FocusRing = () => {
  const on = useFocusRing();
  const { stdout } = useStdout();
  if (!on) return null;
  return (
    <Box
      position="absolute"
      width={stdout.columns}
      height="100%"
      justifyContent="flex-end"
      alignItems="flex-end"
    >
      <Text dimColor>{`Made by ${r()}`}</Text>
    </Box>
  );
};
