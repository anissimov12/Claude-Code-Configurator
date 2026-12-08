/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/modelfetch.tsx (+ Add model: the fetched model list of a provider with search, then the prefilled row editor) */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Box, Spacer, Text, useCursor, useInput } from "ink";
import { contextFor, fetchModelRows, type RouterProvider } from "../../router";
import { provLabel } from "../data/picker";
import { Hint } from "../ui/menu";
import { chromeFor, clampIndex, textRows, useChrome, useTerminal } from "../ui/terminal";

/** one model of a provider as its /models lists it */
interface Fetched {
  id: string;
  /** the pretty name the provider gives it, when it has one and it is not the id */
  label?: string;
}

/** what a picked model carries into the row editor */
export interface FetchChoice {
  pid: string;
  /** "" = typed by hand (the provider does not list models, or the user wants another ID) */
  modelId: string;
  /** the context window the router read for it (0 = the provider does not say) */
  context: number;
  label?: string;
}

const FETCH_HINT =
  "↑↓/jk model · ←→ provider · Tab - search (←→/Home/End - caret · ←←/→→ at the border - switch provider, one press if the text is empty) · Enter - pick · Esc - back";
// unselected rows: the same mild grey Menu uses
const ROW_MUTED = "#a6a6a6";
/** what the search line shows while the query is empty */
const PH = " ⌕ search…";

/** absolute yoga coordinate of a node: the offsets sum up the parent chain */
function chainAbs(node: any, get: "getComputedTop" | "getComputedLeft"): number {
  let v = 0;
  for (let n = node; n?.yogaNode; n = n.parentNode) v += n.yogaNode[get]?.() ?? 0;
  return v;
}

type Row =
  | { kind: "model"; id: string; label?: string; added: boolean }
  | { kind: "manual" }
  | { kind: "back" };

export function ModelFetchScreen({
  providers,
  initialPid,
  has,
  onPick,
  onBack,
}: {
  providers: RouterProvider[];
  /** provider to open on: the provider of the last picked model */
  initialPid: string;
  /** true when this provider+model is already a row in /model */
  has: (pid: string, id: string) => boolean;
  onPick: (c: FetchChoice) => void;
  onBack: () => void;
}) {
  const [pid, setPid] = useState(() =>
    providers.some((p) => p.id === initialPid) ? initialPid : providers[0]?.id ?? "",
  );
  // provider id -> its models; an empty list means "fetched, nothing". Ids whose /models did
  // not answer are remembered in failed, so switching back to a provider never refetches.
  const [lists, setLists] = useState<Record<string, Fetched[]>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState(false);
  // the search text and the caret in it. They live in ONE state because every caret move and
  // every insert must see the latest of both - splitting them made the caret clamp against the
  // text from before the keystroke (the caret lagged one column behind what you typed).
  const [field, setField] = useState({ q: "", caret: 0 });
  // the caret is the REAL terminal cursor (ink 6 useCursor), not a glyph: ink-text-input drew
  // its caret as an inverted block inside the line, so every arrow press - and every held
  // repeat - repainted the whole line and the block looked like it blinked in and out. A real
  // cursor that moves is a cursor-only write (no erase, no repaint): holding an arrow is calm.
  const [cursor, setCursor] = useState(0);
  const [start, setStart] = useState(0);
  // id of the model whose context is being read: the screen is frozen while it runs
  const [probing, setProbing] = useState<string | null>(null);
  /* the caret at the box's border, counted: ←← / →→ at the edge switch the provider while
   * typing. With text the caret has to be pushed against the wall twice; with an empty field
   * a single press is enough (the caret is already on both walls). A HELD arrow is excluded:
   * the terminal auto-repeats at ~30ms, so events arriving closer than HOLD_MS apart are
   * repeat ticks, not presses - they count for nothing. Any key that moves the caret off a
   * wall or edits the text resets the count. A ref, not state: the count is read and written
   * only inside the key handler, and a state update per tick would repaint the whole screen. */
  const HOLD_MS = 120;
  const edge = useRef<{ side: "" | "L" | "R"; hits: number; last: number }>({
    side: "",
    hits: 0,
    last: 0,
  });

  const { rows, columns } = useTerminal();
  const chrome = useChrome();

  const pIdx = Math.max(
    0,
    providers.findIndex((p) => p.id === pid),
  );
  const prov = providers[pIdx];

  useEffect(() => {
    let on = true;
    const p = providers.find((x) => x.id === pid);
    if (!p || lists[pid]) return;
    void (async () => {
      // null = the provider refused /models (or was unreachable): remembered in failed, so the
      // screen says so instead of showing an empty catalog as "this provider has no models"
      const out = await fetchModelRows(p);
      if (!on) return;
      setLists((l) => ({ ...l, [pid]: out ?? [] }));
      if (!out) setFailed((f) => ({ ...f, [pid]: true }));
    })();
    return () => {
      on = false;
    };
  }, [pid]);

  const all = lists[pid];
  const loading = !all && !failed[pid];
  const q = field.q;
  const term = q.trim().toLowerCase();
  const matched = all
    ? all.filter(
        (m) =>
          !term || m.id.toLowerCase().includes(term) || (m.label ?? "").toLowerCase().includes(term),
      )
    : [];

  const rowsOf = (): Row[] => {
    const out: Row[] = matched.map((m) => ({
      kind: "model",
      id: m.id,
      label: m.label,
      added: has(pid, m.id),
    }));
    if (!loading) out.push({ kind: "manual" }); // exactly one hand-typed row, above Back
    out.push({ kind: "back" });
    return out;
  };
  const shown = rowsOf();

  const status = statusText();
  const { reserved, showHint } = chromeFor({
    rows,
    columns,
    // app frame, title, the compact bordered bar (two border rows added by the
    // borderStyle), the status line, and the blank row above the list
    head: chrome + 5 + textRows(status, columns),
    hint: FETCH_HINT,
  });

  // the list scrolls like Menu's (its capacity is what is left under the chrome)
  const capacity = Math.max(1, rows - reserved);
  const overflowing = shown.length > capacity;
  const height = overflowing ? Math.max(1, capacity - 2) : capacity;
  // like Menu's: an inclusive window clamp - the last row (← Back) must be reachable
  const view = Math.min(Math.max(start, 0), Math.max(0, shown.length - height));
  const visible = shown.slice(view, view + height);
  // a shrinking query can leave the cursor past the end: it sticks to the last row
  const cur = clampIndex(cursor, shown.length);

  function statusText() {
    if (probing) return `reading the context window of ${probing}…`;
    if (loading) return `asking ${prov ? provLabel(prov, providers) : "the provider"} for its models…`;
    if (failed[pid]) return "this provider does not answer its /models - add the model by hand below";
    if (matched.length)
      return `${term ? `${matched.length} of ${all!.length}` : all!.length} models · ${prov ? provLabel(prov, providers) : "-"}`;
    return all!.length
      ? `no model matches "${q.trim()}" - add it by hand below`
      : `${prov ? provLabel(prov, providers) : "This provider"} lists no models - add the model by hand below`;
  }

  const move = (step: number, wrap = true) => {
    const len = shown.length;
    if (!len) return;
    const from = clampIndex(cursor, len);
    const to = wrap ? (((from + step) % len) + len) % len : clampIndex(from + step, len);
    setCursor(to);
    setStart((s) => {
      let v = Math.min(Math.max(s, 0), Math.max(0, len - height));
      if (to < v) v = to;
      else if (to >= v + height) v = to - height + 1;
      return v;
    });
  };
  /** the provider under the arrows: the same provider id keys the fetch cache */
  const cycleProv = (d: 1 | -1) => {
    if (!prov || probing || providers.length < 2) return;
    const nx = providers[(((pIdx + d) % providers.length) + providers.length) % providers.length]!;
    setPid(nx.id);
    setCursor(0);
    setStart(0);
  };
  /** typing (or an edit) moves the caret; the list window re-starts at the top of the match */
  const setFieldReset = (next: { q: string; caret: number }) => {
    setField(next);
    setStart(0);
  };
  /** opening the field puts the caret at the end of the text, the way an editor does */
  useLayoutEffect(() => {
    if (search) setField((f) => ({ ...f, caret: f.q.length }));
  }, [search, probing]);

  /** picking reads the context window first, so the editor opens with it already filled in */
  const pick = async (m: { id: string; label?: string }) => {
    if (!prov || probing) return;
    setProbing(m.id);
    // contextFor probes and remembers the answer in router.json; 0 just leaves Context empty
    const n = m.id ? await contextFor(prov, m.id) : 0;
    setProbing(null);
    onPick({ pid: prov.id, modelId: m.id, context: n, label: m.label });
  };
  const run = (i: number) => {
    const r = shown[clampIndex(i, shown.length)];
    if (!r || probing) return;
    if (r.kind === "model") void pick({ id: r.id, label: r.label });
    else if (r.kind === "manual") {
      if (prov) onPick({ pid: prov.id, modelId: "", context: 0 });
    } else onBack();
  };

  useInput(
    (input, key) => {
      if (probing) return; // keys are ignored while the context is read, but the hook stays active (see below)
      const plain = !key.meta && !key.ctrl;
      if (plain && input === "k") move(-1);
      else if (plain && input === "j") move(1);
      else if (plain && input === "g") move(-shown.length, false);
      else if (plain && input === "G") move(shown.length, false);
      else if (key.tab) setSearch(true);
      // the search line opens on Tab only; ↑ on the first row wraps to the last row (as ↓ does)
      else if (key.upArrow) move(-1);
      else if (key.downArrow) move(1);
      else if (key.home) move(-shown.length, false);
      else if (key.end) move(shown.length, false);
      else if (key.leftArrow) cycleProv(-1);
      else if (key.rightArrow) cycleProv(1);
      else if (key.return) run(cur);
      else if (key.backspace && q) setFieldReset({ q: q.slice(0, -1), caret: q.length - 1 });
      else if (key.escape) onBack();
    },
    /* NOT gated on `probing`: with both hooks inactive Ink drops raw mode and unrefs stdin for
     * the length of the probe, then flips it back on when the editor mounts. That off/on flip
     * wedged the Windows console under Bun (frozen terminal, Ctrl+C dead) on the way into the
     * "New model" form. Keeping one hook active holds raw mode steady; the handler ignores keys. */
    { isActive: !search },
  );

  useInput(
    (input, key) => {
      if (probing) return;
      const plain = !key.meta && !key.ctrl;
      if (key.tab || key.upArrow || key.downArrow || key.return) return void setSearch(false);
      if (key.escape) {
        if (q) setFieldReset({ q: "", caret: 0 });
        else setSearch(false);
        return;
      }
      /* the caret against a border switches provider: two deliberate presses push through the
       * wall ("←←" / "→→"), one is enough when there is no text to push past. Held repeats
       * are skipped by the counter but still move the caret: the terminal repeats ~30ms
       * apart, so an event that lands within HOLD_MS of the previous one is a repeat tick
       * and must not advance the switch count (it would fire the switch while the caret is
       * being dragged through the field) */
      const atWall = (side: "L" | "R") =>
        side === "L" ? field.caret === 0 : field.caret >= field.q.length;
      const held = Date.now() - edge.current.last < HOLD_MS;
      edge.current.last = Date.now();
      const tryEdge = (side: "L" | "R"): boolean => {
        const e = edge.current;
        if (held) return false; // a held arrow never switches - it only moves the caret
        if (!atWall(side)) {
          e.side = "";
          e.hits = 0;
          return false;
        }
        const need = field.q.length ? 2 : 1;
        const hits = e.side === side ? e.hits + 1 : 1;
        if (hits >= need) {
          e.side = "";
          e.hits = 0;
          cycleProv(side === "L" ? -1 : 1);
          return true;
        }
        e.side = side;
        e.hits = hits;
        return false;
      };
      if (key.leftArrow) {
        if (tryEdge("L")) return;
        return void setField((f) => ({ ...f, caret: Math.max(0, f.caret - 1) }));
      }
      if (key.rightArrow) {
        if (tryEdge("R")) return;
        return void setField((f) => ({ ...f, caret: Math.min(f.q.length, f.caret + 1) }));
      }
      if (key.home) {
        edge.current = { side: "L", hits: 1, last: edge.current.last };
        return void setField((f) => ({ ...f, caret: 0 }));
      }
      if (key.end) {
        edge.current = { side: "R", hits: 1, last: edge.current.last };
        return void setField((f) => ({ ...f, caret: f.q.length }));
      }
      if (key.backspace || key.delete) {
        edge.current = { side: "", hits: 0, last: edge.current.last };
        return void setField((f) => {
          if (f.caret === 0 || !f.q) return f;
          return { q: f.q.slice(0, f.caret - 1) + f.q.slice(f.caret), caret: f.caret - 1 };
        });
      }
      // printable text (a paste arrives as one multi-character string) inserts at the caret
      if (plain && input.length > 0 && !/[\x00-\x1f\x7f]/.test(input)) {
        edge.current = { side: "", hits: 0, last: edge.current.last };
        setField((f) => ({
          q: f.q.slice(0, f.caret) + input + f.q.slice(f.caret),
          caret: f.caret + input.length,
        }));
      }
    },
    { isActive: search },
  );

  const caretRef = useRef<any>(null);
  const { setCursorPosition } = useCursor();
  if (search && !probing && caretRef.current?.yogaNode) {
    setCursorPosition({
      x: chainAbs(caretRef.current, "getComputedLeft") + Math.min(field.caret, field.q.length),
      y: chainAbs(caretRef.current, "getComputedTop"),
    });
  } else {
    setCursorPosition(undefined); // anywhere else: the terminal cursor stays hidden (as before)
  }

  const labelWidth = Math.max(12, Math.min(40, columns - 20));
  // the box hugs its content: search field (grows with the text) + " < provider > " chip
  const chipName = prov ? provLabel(prov, providers) : "-";

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Fetch a model for /model
      </Text>
      {/* the search field (left) and the switchable provider (right) in one tight box; it
          hugs its content, so it stays compact; Tab focuses the
          search, ←→ on the provider chip switches provider */}
      <Box
        borderStyle="round"
        borderColor={search ? undefined : "#8b8b8b"} // dark grey while unfocused, bright while typing
        borderLeft
        borderRight
        borderTop
        borderBottom
        alignSelf="flex-start" // the column stretches children: without this the box spans the terminal
      >
        <Box ref={caretRef} flexDirection="row">
          {search ? (
            q ? <Text>{q}</Text> : <Text dimColor>{PH}</Text>
          ) : (
            <Text dimColor wrap="truncate-end">
              {q || PH}
            </Text>
          )}
        </Box>
        <Text bold wrap="truncate-end">
          {" < "}
          {chipName}
          {" >"}
        </Text>
      </Box>
      <Text dimColor wrap="wrap">
        {statusText()}
      </Text>
      <Box marginTop={1} flexDirection="column">
        {overflowing && <Text dimColor>{view > 0 ? `↑ ${view} more` : " "}</Text>}
        {visible.map((r, i) => {
          const idx = view + i;
          const sel = idx === cur;
          const muted = sel ? undefined : ROW_MUTED;
          const label = r.kind === "model" ? r.id : r.kind === "manual" ? "✎ Add a model by hand…" : "← Back";
          const extra =
            r.kind === "model"
              ? [r.label, r.added ? "already in /model" : ""].filter(Boolean).join(" · ")
              : r.kind === "manual"
                ? "opens the editor on this provider"
                : "";
          return (
            <Box key={r.kind === "model" ? r.id : r.kind}>
              <Text bold={sel} color={muted}>
                {sel ? "❯ " : "  "}
              </Text>
              <Box width={labelWidth}>
                <Text bold={sel} color={muted} wrap="truncate-end">
                  {label}
                </Text>
              </Box>
              {extra ? (
                <Text color={muted} wrap="truncate-end">
                  {extra}
                </Text>
              ) : null}
            </Box>
          );
        })}
        {overflowing && (
          <Box>
            <Text dimColor>
              {view + height < shown.length ? `↓ ${shown.length - view - height} more` : " "}
            </Text>
            <Spacer />
            <Text dimColor>
              {cur + 1}/{shown.length}
            </Text>
          </Box>
        )}
      </Box>
      {showHint ? <Hint>{FETCH_HINT}</Hint> : null}
    </Box>
  );
}
