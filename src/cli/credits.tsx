/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/credits.tsx (the full-screen credits: the main menu's "♥ Credits" row) */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, Text, useInput } from "ink";
import { APP_VERSION } from "../config";
import { useTerminal } from "./ui/terminal";

const k = [45, 47, 42, 45];
const d = [26, 12, 2, 14, 22, 19, 27, 22];
const author = () => String.fromCharCode(...d.map((c, i) => c ^ k[i % k.length]! ^ 0x5a));

export type Cell = { ch: string; fg?: string; bold?: boolean; dim?: boolean };
export type Grid = Cell[][];

const grey = (v: number) => {
  const c = Math.round(255 * Math.max(0, Math.min(1, v)))
    .toString(16)
    .padStart(2, "0");
  return `#${c}${c}${c}`;
};

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type Star = { x: number; y: number; layer: number; phase: number };
const LAYERS = [
  { speed: 0.12, chars: ["·", "·", "."], color: grey(0.33), dim: true },
  { speed: 0.3, chars: [".", "+", "·"], color: grey(0.62), dim: false },
  { speed: 0.65, chars: ["*", "+", "✦"], color: grey(0.95), dim: false },
];
export const makeStars = (w: number, h: number): Star[] => {
  const r = rng(w * 131 + h);
  const n = Math.max(12, Math.floor((w * h) / 22));
  return Array.from({ length: n }, (_, i) => ({
    x: r() * w,
    y: Math.floor(r() * h),
    layer: i % 7 === 0 ? 2 : i % 3 === 0 ? 1 : 0,
    phase: Math.floor(r() * 1000),
  }));
};

const blank = (w: number, h: number): Grid => Array.from({ length: h }, () => Array.from({ length: w }, () => ({ ch: " " })));

const put = (g: Grid, row: number, col: number, text: string, style: Omit<Cell, "ch"> | ((i: number) => Omit<Cell, "ch">) = {}) => {
  const line = g[row];
  if (!line) return;
  [...text].forEach((ch, i) => {
    if (col + i >= 0 && col + i < line.length) line[col + i] = { ch, ...(typeof style === "function" ? style(i) : style) };
  });
};

const centered = (w: number, text: string) => Math.max(0, Math.floor((w - [...text].length) / 2));

const COINS = [
  { name: "ETH", addr: "0x5a3C1f348A5b03D1230DdD3099b6F26520dCdF97" },
  { name: "BTC", addr: "bc1qsgsu9sszk46gxj7xek7eujcluahkfu3ryn8jl6" },
  { name: "TRON", addr: "THX1seqksC8h3He3PE2c2BadZ9XkumFatx" },
];

export const scene = (w: number, h: number, t: number, stars: Star[]): Grid => {
  const g = blank(w, h);

  for (const s of stars) {
    const L = LAYERS[s.layer]!;
    const x = (((s.x - t * L.speed) % w) + w) % w;
    const ch = L.chars[Math.floor((t + s.phase) / 9) % L.chars.length]!;
    put(g, s.y, Math.floor(x), ch, { fg: L.color, dim: L.dim });
  }

  const period = 64;
  const phase = t % period;
  if (phase < 22) {
    const r = rng(Math.floor(t / period) + 7);
    const x0 = Math.floor(w * (0.35 + r() * 0.6));
    const y0 = Math.floor(r() * Math.max(1, h * 0.35));
    for (let i = 0; i < 7; i++) {
      const p = phase - i;
      if (p < 0) continue;
      const fade = 1 - i / 7;
      put(g, y0 + p, x0 - p * 2, i === 0 ? "✦" : i < 3 ? "•" : "·", { fg: grey(0.3 + 0.7 * fade), bold: i === 0 });
    }
  }

  const waveRow = h - 2; // between the support block and the hint row
  const ramp = "▁▂▃▄▅▆▇█";
  for (let x = 0; x < w; x++) {
    const v = (Math.sin(x / 5 + t / 6) + Math.sin(x / 11 - t / 9) + 2) / 4;
    put(g, waveRow, x, ramp[Math.min(ramp.length - 1, Math.floor(v * ramp.length))]!, {
      fg: grey(0.22 + 0.5 * v),
      dim: v < 0.35,
    });
  }

  const name = author();
  const lead = "Made by ".length;
  const span = name.length + 12;
  const sheenAt = (t / 2) % span - 4;
  const sheen = (i: number) => ({ fg: grey(0.62 + 0.38 * Math.max(0, 1 - Math.abs(i - lead - sheenAt) * 0.45)), bold: true });
  const made: { text: string; style: Omit<Cell, "ch"> | ((i: number) => Omit<Cell, "ch">) }[] = [
    { text: "Claude Code Configurator", style: { bold: true } },
    { text: `ccfg v${APP_VERSION}`, style: { dim: true } },
    { text: "", style: {} },
    { text: `Made by ${name}`, style: (i) => (i < lead ? { dim: true } : sheen(i)) },
    { text: "github.com/anissimov12", style: { fg: grey(0.62) } },
  ];
  const panelW = Math.min(w, Math.max(...made.map((m) => [...m.text].length)) + 8);
  const panelH = made.length + 2;

  const compact = w < 54;
  const supportLines = 1 + (compact ? COINS.length * 2 : COINS.length);
  const supportH = supportLines;
  const hintRow = h - 1;
  let panelTop = Math.floor((h - 1 - panelH) / 2);
  let supportTop = h - 1 - supportH - 1;
  if (supportTop < panelTop + panelH + 1) {
    const total = panelH + 1 + supportH;
    panelTop = Math.max(0, Math.floor((h - 1 - total) / 2));
    supportTop = panelTop + panelH + 1;
  }

  const left = centered(w, " ".repeat(panelW));
  for (let y = panelTop - 1; y <= panelTop + panelH; y++) put(g, y, left - 1, " ".repeat(panelW + 2));
  put(g, panelTop, left, "╭" + "─".repeat(panelW - 2) + "╮", { fg: grey(0.42) });
  put(g, panelTop + panelH - 1, left, "╰" + "─".repeat(panelW - 2) + "╯", { fg: grey(0.42) });
  for (let y = 1; y < panelH - 1; y++) {
    put(g, panelTop + y, left, "│", { fg: grey(0.42) });
    put(g, panelTop + y, left + panelW - 1, "│", { fg: grey(0.42) });
  }
  made.forEach((m, i) => put(g, panelTop + 1 + i, centered(w, m.text), m.text, m.style));

  const pulse = Math.floor(t / 8) % 2 === 0;
  const title = "♥ Support the project";
  const addrW = Math.max(...COINS.map((c) => c.addr.length));
  const supportW = compact ? addrW : 6 + addrW;
  for (let y = supportTop - 1; y <= supportTop + supportH - 1; y++) put(g, y, centered(w, " ".repeat(supportW)) - 2, " ".repeat(supportW + 4));
  put(g, supportTop, centered(w, title), title, { fg: grey(pulse ? 1 : 0.62), bold: true });
  if (compact) {
    COINS.forEach((c, i) => {
      put(g, supportTop + 1 + i * 2, centered(w, c.name), c.name, { bold: true });
      put(g, supportTop + 2 + i * 2, centered(w, c.addr), c.addr, { fg: grey(0.82) });
    });
  } else {
    const x0 = centered(w, " ".repeat(supportW));
    COINS.forEach((c, i) => {
      put(g, supportTop + 1 + i, x0, c.name.padEnd(6), { bold: true });
      put(g, supportTop + 1 + i, x0 + 6, c.addr, { fg: grey(0.82) });
    });
  }

  const hint = "press any key to close";
  put(g, hintRow, centered(w, hint), hint, { dim: true });
  return g;
};

const same = (a: Cell, b: Cell) => a.fg === b.fg && a.bold === b.bold && a.dim === b.dim;
const rowOf = (line: Cell[], y: number): ReactNode => {
  const runs: { text: string; cell: Cell }[] = [];
  for (const c of line) {
    const last = runs[runs.length - 1];
    if (last && same(last.cell, c)) last.text += c.ch;
    else runs.push({ text: c.ch, cell: c });
  }
  return (
    <Text key={y} wrap="truncate">
      {runs.map((r, i) => (
        <Text key={i} color={r.cell.fg} bold={r.cell.bold} dimColor={r.cell.dim}>
          {r.text}
        </Text>
      ))}
    </Text>
  );
};

export const FRAME_MS = 80;

export function Credits({ onClose }: { onClose: () => void }) {
  const { rows, columns } = useTerminal();
  const w = Math.max(10, columns - 1);
  const h = Math.max(6, rows - 1);
  const stars = useMemo(() => makeStars(w, h), [w, h]);
  const [t, setT] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setT((n) => n + 1), FRAME_MS);
    return () => clearInterval(id);
  }, []);

  const since = useRef(Date.now());
  useInput(() => {
    if (Date.now() - since.current > 400) onClose();
  });

  const grid = scene(w, h, t, stars);
  return <Box flexDirection="column">{grid.map(rowOf)}</Box>;
}
