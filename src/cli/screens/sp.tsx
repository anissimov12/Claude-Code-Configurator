/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/sp.tsx (System Prompt hook: the screen and the nano-style prompt editor) */

import { useEffect, useState } from "react";
import { Box, Text, useInput } from "ink";
import { estTokens, loadRouter, type RouterConfig } from "../../router";
import { fmtTokens } from "../data/picker";
import {
  applySpSave,
  defaultPrompt,
  editorSeed,
  fromLines,
  lastSeenPreview,
  lastSeenStats,
  leanPrompt,
  promptToSend,
  spStats,
  toLines,
} from "../data/sp";
import { Hint, Menu, type MenuItem } from "../ui/menu";
import { keepIfSame } from "../ui/util";
import { chromeFor, clampIndex, textRows, useChrome, useTerminal } from "../ui/terminal";

const SP_NOTE =
  "With the hook on, the router sends OUR system prompt instead of Claude Code's own: the model " +
  "answers through the shorter text, Claude Code's context meter counts the smaller prompt, and " +
  "the provider is paid for it too. The router records what Claude Code really sends, so " +
  "'Edit System Prompt' can start from the live text. Note: with the hook on there is no need for " +
  "the CLAUDE_CODE_ATTRIBUTION_HEADER=0 env setting - the request carries our prompt, so there is " +
  "nothing of Claude Code's own text for that header to describe.";

/*
 * The screen reads router.json itself (loadRouter + a 2 s poll, like the tools screen): the
 * router process records the live Claude Code prompt into the file, and only a fresh read
 * shows it here. Saves go through setRouter on that fresh copy, so a save never overwrites
 * what the router process wrote in between.
 */
export function SystemPromptScreen({
  setRouter,
  notify,
  onBack,
}: {
  setRouter: (next: RouterConfig) => boolean;
  notify: (ok: boolean, text: string) => void;
  onBack: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [live, setLive] = useState<RouterConfig>(() => loadRouter());
  useEffect(() => {
    setLive(loadRouter());
    const t = setInterval(() => setLive((prev) => keepIfSame(prev, loadRouter())), 2000);
    return () => clearInterval(t);
  }, []);
  const save = (next: RouterConfig): boolean => {
    if (!setRouter(next)) return false;
    setLive(next);
    return true;
  };
  const { rows, columns } = useTerminal();
  const hint = "↑↓ select · →/Enter open · Esc back";
  const { reserved, showNote, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 4, // app frame, title, the two stats lines, the blank under them
    hint,
    note: SP_NOTE,
  });

  if (editing) return <SpEditor router={live} setRouter={save} notify={notify} onBack={() => setEditing(false)} />;

  const sp = live.systemPrompt;
  const lean = leanPrompt();
  const leanTok = estTokens(lean);
  const seen = lastSeenStats(live);
  const sending = sp.enabled
    ? sp.useLean
      ? `lean · ~${fmtTokens(leanTok)} tok`
      : sp.custom.trim()
        ? `custom · ~${fmtTokens(spStats(sp.custom.trim()).tok)} tok`
        : "nothing saved yet"
    : "Claude Code's own";

  const toggleEnable = () => {
    const on = !sp.enabled;
    if (!save({ ...live, systemPrompt: { ...sp, enabled: on } })) return;
    const what = promptToSend({ ...live, systemPrompt: { ...sp, enabled: true } });
    notify(
      true,
      on
        ? what
          ? `System Prompt hook: on - sends ${sp.useLean ? "the Lean prompt" : "the saved custom prompt"} - applies to the next request`
          : "System Prompt hook: on - but nothing saved yet, Claude Code's own prompt still passes"
        : "System Prompt hook: off - Claude Code's own prompt passes through - applies to the next request",
    );
  };

  const applyLean = () => {
    if (!lean.trim()) return notify(false, "No Lean prompt yet");
    const next = applySpSave(live, { lean: true, custom: "" });
    if (!save(next)) return;
    notify(
      true,
      `Lean prompt applied: ~${fmtTokens(leanTok)} tok instead of ~${fmtTokens(seen.tok)} tok` +
        `${sp.enabled ? " - sent on the next request" : " - switch 'Enable' on to send it"}`,
    );
  };

  const items: MenuItem[] = [
    {
      label: "Enable",
      flag: sp.enabled,
      value: <Text dimColor>{sending}</Text>,
      onSelect: toggleEnable,
      onLeft: toggleEnable,
      onRight: toggleEnable,
    },
    {
      label: "Lean current System Prompt",
      value: <Text dimColor>{lean.trim() ? `~${fmtTokens(leanTok)} tok` : "no lean text"}</Text>,
      onSelect: applyLean,
      onLeft: applyLean,
      onRight: applyLean,
    },
    {
      label: "Edit System Prompt",
      value: (
        <Text dimColor>
          {sp.custom
            ? `${spStats(sp.custom).lines} lines · ~${fmtTokens(spStats(sp.custom).tok)} tok`
            : `nothing saved - opens with the built-in starting prompt (~${fmtTokens(estTokens(defaultPrompt()))} tok)`}
        </Text>
      ),
      onSelect: () => setEditing(true),
    },
    { label: "← Back", onSelect: onBack },
  ];

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        System Prompt Replacer
      </Text>
      <Text dimColor wrap="truncate-end">
        {`sending: ${sending} · Claude Code itself sends ~${fmtTokens(seen.tok)} tok (${seen.chars} chars)`}
      </Text>
      <Text dimColor wrap="truncate-end">
        {`Claude Code sends: ${lastSeenPreview(live, columns)}`}
      </Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} cursorKey="sp" reserved={reserved} />
      </Box>
      {showNote ? <Hint>{SP_NOTE}</Hint> : null}
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}

/* MARK: the editor */

const EDIT_HINT =
  "^S Save · ^X/Esc Exit · ^K Cut line · ^U Paste · ^Z Undo · ↑/↓/←/→ Move · Home/End";

type Mode = "edit" | "yn";

function SpEditor({
  router,
  setRouter,
  notify,
  onBack,
}: {
  router: RouterConfig;
  setRouter: (next: RouterConfig) => boolean;
  notify: (ok: boolean, text: string) => void;
  onBack: () => void;
}) {
  const { rows, columns } = useTerminal();
  const seed = editorSeed(router);
  const [lines, setLines] = useState<string[]>(() => toLines(seed));
  const [baseline, setBaseline] = useState(seed);
  const [row, setRow] = useState(0);
  const [col, setCol] = useState(0);
  const [clip, setClip] = useState("");
  const [hist, setHist] = useState<{ lines: string[]; row: number; col: number }[]>([]);
  const [mode, setMode] = useState<Mode>("edit");
  const [msg, setMsg] = useState("");

  const dirty = fromLines(lines) !== baseline;
  const text = fromLines(lines);
  const stats = spStats(text);

  const chrome = useChrome();
  const head = chrome + 2; // title + stats line
  const statusShown = mode !== "edit" || msg !== "";
  const bottomRows = (mode === "edit" ? 1 + textRows(EDIT_HINT, columns) : 0) + (statusShown ? 1 : 0);
  const body = Math.max(3, rows - head - bottomRows - 1); // -1 = the chrome slack
  const numW = String(Math.max(1, lines.length)).length;
  /* the app frame is paddingX={1} (two columns) and the gutter is numW + 1 - a wrapped segment
   * must fit inside what is left, or the row overflows and Ink truncates it with "…" instead */
  const VIEW_W = Math.max(10, columns - 2 - numW - 1);

  const wrapSegments = (line: string, w: number): [number, number][] => {
    const segs: [number, number][] = [];
    let s = 0;
    while (line.length - s > w) {
      let e = s + w;
      const sp = line.lastIndexOf(" ", e - 1); // break after a space near the edge when there is one
      if (sp > s + w / 2) e = sp + 1;
      segs.push([s, e]);
      s = e;
    }
    segs.push([s, line.length]);
    return segs;
  };

  const pushHist = () => setHist((h) => [...h.slice(-199), { lines: [...lines], row, col }]);

  const jump = (r: number, c: number) => {
    const rr = clampIndex(r, lines.length);
    const line = lines[rr] ?? "";
    setRow(rr);
    setCol(Math.max(0, Math.min(c, line.length)));
    setMsg("");
  };

  const save = (): string | void => {
    const t = fromLines(lines);
    if (!setRouter(applySpSave(router, { lean: false, custom: t }))) return "Could not write router.json";
    setBaseline(t);
    setMsg(`Saved: ${toLines(t).length} lines · ~${fmtTokens(estTokens(t))} tok - applies to the next request`);
  };

  const leave = (doSave: boolean) => {
    if (doSave) {
      const err = save();
      if (typeof err === "string") {
        setMsg(err);
        return;
      }
    }
    onBack();
  };

  const tryExit = () => {
    if (dirty) {
      setMode("yn");
      setMsg("");
    } else leave(false);
  };

  const insertText = (raw: string) => {
    /* a Windows/Mac paste arrives with \r in it; a raw \r left inside a line moves the terminal
     * back to column 0, so the next rendered row overwrites this one (lines vanish or glue) */
    const s = raw.replace(/\r\n?/g, "\n");
    pushHist();
    const parts = s.split("\n");
    const cur = lines[row] ?? "";
    if (parts.length === 1) {
      const next = [...lines];
      next[row] = cur.slice(0, col) + parts[0]! + cur.slice(col);
      setLines(next);
      setCol(col + parts[0]!.length);
    } else {
      const mid = parts.slice(1, -1);
      const lastTail = parts[parts.length - 1]! + cur.slice(col);
      const next = [
        ...lines.slice(0, row),
        cur.slice(0, col) + parts[0]!,
        ...mid,
        lastTail,
        ...lines.slice(row + 1),
      ];
      setLines(next);
      setRow(row + parts.length - 1);
      setCol(parts[parts.length - 1]!.length);
    }
    setMsg("");
  };

  const insertNewline = () => {
    pushHist();
    const cur = lines[row] ?? "";
    setLines([...lines.slice(0, row), cur.slice(0, col), cur.slice(col), ...lines.slice(row + 1)]);
    setRow(row + 1);
    setCol(0);
    setMsg("");
  };

  const backspace = () => {
    pushHist();
    if (col > 0) {
      const cur = lines[row] ?? "";
      const next = [...lines];
      next[row] = cur.slice(0, col - 1) + cur.slice(col);
      setLines(next);
      setCol(col - 1);
    } else if (row > 0) {
      const prev = lines[row - 1] ?? "";
      const cur = lines[row] ?? "";
      setLines([...lines.slice(0, row - 1), prev + cur, ...lines.slice(row + 1)]);
      setRow(row - 1);
      setCol(prev.length);
    } else setHist((h) => h.slice(0, -1));
    setMsg("");
  };

  const deleteChar = () => {
    const line = lines[row] ?? "";
    if (col < line.length) {
      pushHist();
      const next = [...lines];
      next[row] = line.slice(0, col) + line.slice(col + 1);
      setLines(next);
    } else if (row < lines.length - 1) {
      pushHist();
      setLines([...lines.slice(0, row), line + (lines[row + 1] ?? ""), ...lines.slice(row + 2)]);
    }
    setMsg("");
  };

  const cutLine = () => {
    setClip(lines[row] ?? "");
    pushHist();
    const next = [...lines];
    next[row] = "";
    setLines(next);
    setCol(0);
    setMsg("");
  };

  const paste = () => {
    if (!clip) {
      setMsg("Paste buffer is empty - ^K cuts the current line first");
      return;
    }
    insertText(clip);
  };

  const undo = () => {
    const last = hist[hist.length - 1];
    if (!last) {
      setMsg("Nothing to undo");
      return;
    }
    setHist(hist.slice(0, -1));
    setLines([...last.lines]);
    setRow(clampIndex(last.row, last.lines.length));
    setCol(Math.max(0, Math.min(last.col, (last.lines[clampIndex(last.row, last.lines.length)] ?? "").length)));
    setMsg("Undone");
  };

  useInput(
    (input, key) => {
      if (mode === "yn") {
        if (input === "n" || input === "N") {
          setMode("edit");
          return leave(false);
        }
        if (input === "y" || input === "Y" || key.return) {
          setMode("edit");
          return leave(true);
        }
        if (key.escape) {
          setMode("edit");
          setMsg("Exit cancelled - keep editing, ^S saves");
          return;
        }
        return;
      }

      if (key.ctrl && input.length === 1) {
        const c = input.toLowerCase();
        if (c === "s") return void save();
        if (c === "x") return tryExit();
        if (c === "k") return cutLine();
        if (c === "u") return paste();
        if (c === "z") return undo();
        return; // ^C stays with the app's own quit handler; the other Ctrl letters do nothing
      }

      /* navigation and editing */
      if (key.escape) return tryExit();
      if (key.upArrow) return jump(row - 1, col);
      if (key.downArrow) return jump(row + 1, col);
      if (key.leftArrow) {
        if (col > 0) {
          setCol(col - 1);
          setMsg("");
        } else if (row > 0) jump(row - 1, (lines[row - 1] ?? "").length);
        return;
      }
      if (key.rightArrow) {
        const len = (lines[row] ?? "").length;
        if (col < len) {
          setCol(col + 1);
          setMsg("");
        } else if (row < lines.length - 1) jump(row + 1, 0);
        return;
      }
      if (key.home) {
        setCol(0);
        setMsg("");
        return;
      }
      if (key.end) {
        setCol((lines[row] ?? "").length);
        setMsg("");
        return;
      }
      if (key.pageUp) return jump(0, col);
      if (key.pageDown) return jump(lines.length - 1, col);
      if (key.return) return insertNewline();
      if (key.backspace || key.delete) return backspace();
      if (key.tab) return insertText("  ");
      if (input && !key.meta) insertText(input); // typing and pastes (a paste arrives as one event)
    },
    { isActive: true },
  );

  /* the cursor sits in the wrapped segment that holds col; a cursor at the very end of a line
   * falls onto the segment that ends there, so it is always visible */
  const segs = lines.map((ln, i) => wrapSegments(ln, VIEW_W).map(([a, b]) => ({ line: i, a, b })));
  const flat = segs.flat();
  const curLine = lines[clampIndex(row, lines.length)] ?? "";
  const atSeg = (s: { line: number; a: number; b: number }) =>
    s.line === row && ((col >= s.a && col < s.b) || (col === curLine.length && s.b === col));
  const cursorAt = flat.findIndex(atSeg);

  /* paginate by wrapped rows, keeping the cursor's row near the middle of the body */
  const anchor = cursorAt >= 0 ? cursorAt : 0;
  const top = Math.max(0, Math.min(anchor - Math.floor(body / 2), Math.max(0, flat.length - body)));
  const shown = flat.slice(top, top + body);

  const statusLine =
    mode === "yn"
      ? "Save modified buffer? (Y/n, default Y) · Esc - keep editing"
      : msg;

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        System Prompt <Text dimColor>{`~${fmtTokens(stats.tok)} tok`}</Text>
        {dirty ? <Text> ●</Text> : null}
      </Text>
      <Text dimColor wrap="truncate-end">
        {`${stats.lines} lines · ${stats.chars} chars · ${
          router.systemPrompt.enabled
            ? router.systemPrompt.useLean
              ? "useLean - saving here switches to custom"
              : "custom"
            : "hook off - saving stores without sending"
        } · line ${row + 1}/${lines.length}`}
      </Text>
      <Box flexDirection="column">
        {shown.map((s, i) => {
          const isCur = s.line === row;
          const line = lines[s.line] ?? "";
          const curAt = isCur && atSeg(s) ? col - s.a : -1;
          return (
            <Box key={i}>
              {/* the number marks the head of a logical line; the wrapped continuation rows leave
                  the gutter blank, so the numbers still count real \n breaks, not wrap rows.
                  one exception: the cursor's row carries its number too, to be findable */}
              <Text bold={isCur} dimColor={!isCur}>
                {s.a === 0 || top + i === cursorAt ? `${String(s.line + 1).padStart(numW)} ` : " ".repeat(numW + 1)}
              </Text>
              <Text wrap="truncate-end">
                {curAt >= 0 ? (
                  <>
                    {line.slice(s.a, Math.max(s.a, s.a + curAt))}
                    <Text inverse>{line.slice(col, col + 1) || " "}</Text>
                    {line.slice(col + 1, s.b)}
                  </>
                ) : (
                  line.slice(s.a, s.b)
                )}
              </Text>
            </Box>
          );
        })}
      </Box>
      {statusShown ? (
        <Text bold wrap="truncate-end">
          {statusLine}
        </Text>
      ) : null}
      {mode === "edit" ? <Hint>{EDIT_HINT}</Hint> : null}
    </Box>
  );
}
