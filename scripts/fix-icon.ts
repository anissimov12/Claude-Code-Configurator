/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* scripts/fix-icon.ts (repairs the icon of a Windows exe that `bun build --compile --windows-icon` made)
 *
 * Bun (checked on 1.4.4) swaps the pictures of its stock icon (RT_ICON 1..N) for ours but leaves the
 * stock RT_GROUP_ICON in place: a NAMED group that still says "one 256x256 image of 270600 bytes,
 * RT_ICON 1", next to our own group (6 sizes) under a numeric id. Explorer takes the first group, and
 * named ones come first - so it read a 16x16 picture through a 256x256 description: the generic icon
 * at small sizes (List view), a blown-up smudge at larger ones.
 * The fix is in the resource directory of the RT_GROUP_ICON type: the named entry is pointed at our
 * group's data and the numeric entry is dropped. Nothing moves, only two pointers and two counters
 * change, so the file stays the same size. Idempotent: an exe that is already right is left alone.
 *
 *   bun scripts/fix-icon.ts dist/ccfg-windows-x64.exe [more.exe ...]      (build.ts and the release workflow call it) */

import { readFileSync, writeFileSync } from "node:fs";

const RT_GROUP_ICON = 14;
const HIGH = 0x80000000;

/** returns what it did, as a short sentence; throws only when the file cannot be read or written */
export function fixExeIcon(file: string): string {
  const buf = readFileSync(file);
  const pe = buf.length > 0x40 ? buf.readUInt32LE(0x3c) : 0;
  if (!pe || buf.toString("latin1", pe, pe + 4) !== "PE\0\0") return "not a PE file";

  const coff = pe + 4;
  const sections = coff + 20 + buf.readUInt16LE(coff + 16);
  const count = buf.readUInt16LE(coff + 2);
  const opt = coff + 20;
  const dirs = opt + (buf.readUInt16LE(opt) === 0x20b ? 112 : 96); // PE32+ / PE32 data directories
  const resRva = buf.readUInt32LE(dirs + 2 * 8); // directory 2 = resources
  if (!resRva) return "no resources";

  let base = -1;
  for (let i = 0; i < count; i++) {
    const s = sections + 40 * i;
    const va = buf.readUInt32LE(s + 12);
    const span = Math.max(buf.readUInt32LE(s + 8), buf.readUInt32LE(s + 16));
    if (resRva >= va && resRva < va + span) base = resRva - va + buf.readUInt32LE(s + 20);
  }
  if (base < 0) return "resource section not found";

  // IMAGE_RESOURCE_DIRECTORY: 16 bytes (named count @12, id count @14), then 8-byte entries (name/id, offset)
  const table = (rel: number) => ({ at: base + rel, named: buf.readUInt16LE(base + rel + 12), ids: buf.readUInt16LE(base + rel + 14) });
  const root = table(0);
  let groups = -1;
  for (let i = 0; i < root.named + root.ids; i++) {
    const e = root.at + 16 + 8 * i;
    const id = buf.readUInt32LE(e);
    const off = buf.readUInt32LE(e + 4);
    if (!(id & HIGH) && id === RT_GROUP_ICON && off & HIGH) groups = off & ~HIGH;
  }
  if (groups < 0) return "no icon groups";

  const g = table(groups);
  if (g.named < 1 || g.ids < 1) return "nothing to fix"; // one group only: stock icon, or already repaired
  const stock = g.at + 16; // the first named entry: what Explorer reads
  const ours = stock + 8 * g.named; // the first numeric entry: what --windows-icon wrote
  buf.writeUInt32LE(buf.readUInt32LE(ours + 4), stock + 4);
  buf.writeUInt16LE(1, g.at + 12);
  buf.writeUInt16LE(0, g.at + 14);
  writeFileSync(file, buf);
  return "fixed";
}

if (process.argv[1] && /fix-icon\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.error("usage: bun scripts/fix-icon.ts <exe> [<exe> ...]");
    process.exit(2);
  }
  let bad = false;
  for (const f of files) {
    try {
      console.log(`${f}: ${fixExeIcon(f)}`);
    } catch (e) {
      bad = true;
      console.error(`${f}: ${(e as Error).message}`);
    }
  }
  process.exit(bad ? 1 : 0);
}
