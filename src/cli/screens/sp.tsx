/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/sp.tsx (System Prompt hook: the screen and the nano-style prompt editor) */

import { useEffect, useState } from "react";
import { Box, Text, useInput } from "ink";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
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
import { chromeFor, clampIndex, useChrome, useTerminal } from "../ui/terminal";

const SP_NOTE =
  "With the hook on, the router sends OUR system prompt instead of Claude Code's own: the model " +
  "answers through the shorter text, Claude Code's context meter counts the smaller prompt, and " +
  "the provider is paid for it too. The router records what Claude Code really sends, so " +
  "'Edit System Prompt' can start from the live text.";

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
    const t = setInterval(() => setLive(loadRouter()), 2000);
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
        System Prompt Hook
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

const EDIT_HINTS = [
  "^S Save · ^X Exit · ^K Cut line · ^U Paste · ^A/E Start/End of line · ^D Delete · ^W Find",
  "^Y/^V Page up/down · ↑↓←→ Move · Home/End · Enter New line · ^Z Undo · ^R Read a file · ^G Help · Esc Exit",
];

const HELP_LINES = [
  "GNU Nano layout (what the terminal can deliver through Ink):",
  "  ^S save · ^X exit (asks Save? Y/N when unsaved, default Y) · Esc = same as ^X",
  "  ^K cut the current line · ^U paste it back · ^D delete the char under the cursor",
  "  ^A start of line · ^E end of line · ^W find (next occurrence, wraps around)",
  "  ^V page down · ^Z undo · ^R read a file into the buffer (path at the prompt)",
  "  ↑ ↓ ← → move · Home/End jump · Enter new line · type or paste to insert",
  "  ^G toggle this help · Ctrl+C quits the app (the terminal reserves it)",
];

type Mode = "edit" | "find" | "read" | "yn";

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
  const [colStart, setColStart] = useState(0);
  const [clip, setClip] = useState("");
  const [hist, setHist] = useState<{ lines: string[]; row: number; col: number }[]>([]);
  const [mode, setMode] = useState<Mode>("edit");
  const [promptBuf, setPromptBuf] = useState("");
  const [msg, setMsg] = useState("");
  const [help, setHelp] = useState(false);

  const dirty = fromLines(lines) !== baseline;
  const text = fromLines(lines);
  const stats = spStats(text);

  const chrome = useChrome();
  const head = chrome + 2; // title + stats line
  const statusShown = mode !== "edit" || msg !== "";
  const bottomRows = help
    ? HELP_LINES.length + 2 // the help lines + their own hint
    : (mode === "edit" ? 3 : 0) + (statusShown && !help ? 1 : 0); // the two hint lines + their blank
  const body = Math.max(3, rows - head - bottomRows - 1); // -1 = the chrome slack
  const numW = String(Math.max(1, lines.length)).length;
  const VIEW_W = Math.max(10, columns - numW - 1);

  const pushHist = () => setHist((h) => [...h.slice(-199), { lines: [...lines], row, col }]);

  const jump = (r: number, c: number) => {
    const rr = clampIndex(r, lines.length);
    const line = lines[rr] ?? "";
    const cc = Math.max(0, Math.min(c, line.length));
    setRow(rr);
    setCol(cc);
    setColStart((s) => Math.min(Math.max(s, 0), Math.max(0, cc - VIEW_W + 1)));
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
    notify(true, `System Prompt editor: ${doSave ? "saved and " : ""}closed`);
    onBack();
  };

  const tryExit = () => {
    if (dirty) {
      setMode("yn");
      setMsg("");
    } else leave(false);
  };

  const insertText = (s: string) => {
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
      setColStart(0);
    }
    setMsg("");
  };

  const insertNewline = () => {
    pushHist();
    const cur = lines[row] ?? "";
    setLines([...lines.slice(0, row), cur.slice(0, col), cur.slice(col), ...lines.slice(row + 1)]);
    setRow(row + 1);
    setCol(0);
    setColStart(0);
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
      setColStart(Math.max(0, prev.length - VIEW_W + 1));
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
    setColStart(0);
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

  const page = (d: number) => jump(row + d * (body - 2), col);

  const doFind = () => {
    const typed = promptBuf.trim();
    const q = typed.toLowerCase();
    setMode("edit");
    setPromptBuf("");
    if (!q) {
      setMsg("Find: empty - cancelled");
      return;
    }
    for (let i = row; i < lines.length; i++) {
      const at = (lines[i] ?? "").toLowerCase().indexOf(q, i === row ? col + 1 : 0);
      if (at >= 0) {
        jump(i, at);
        setMsg(`Found at line ${i + 1}`);
        return;
      }
    }
    for (let i = 0; i <= row; i++) {
      const at = (lines[i] ?? "").toLowerCase().indexOf(q);
      if (at >= 0 && (i < row || at < col)) {
        jump(i, at);
        setMsg(`Found at line ${i + 1} (wrapped)`);
        return;
      }
    }
    setMsg(`Not found: "${typed}"`);
  };

  const readFile = () => {
    const p = promptBuf.trim().replace(/^"|"$/g, "");
    const typed = promptBuf.trim();
    setMode("edit");
    setPromptBuf("");
    if (!p) {
      setMsg("Read: empty path - cancelled");
      return;
    }
    try {
      const raw = readFileSync(p.startsWith("~") ? p.replace(/^~/, homedir()) : p, "utf8");
      insertText(raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n"));
      setMsg(`Read ${toLines(raw).length} lines from ${typed}`);
    } catch (e) {
      setMsg(`Could not read ${typed}: ${(e as Error).message}`);
    }
  };

  useInput(
    (input, key) => {
      /* prompt lines: find / read a file */
      if (mode === "find" || mode === "read") {
        if (key.return) return mode === "find" ? doFind() : readFile();
        if (key.escape) {
          setMode("edit");
          setPromptBuf("");
          setMsg("Cancelled");
          return;
        }
        if (key.backspace || key.delete) return setPromptBuf((p) => p.slice(0, -1));
        if (input && !key.ctrl && !key.meta) setPromptBuf((p) => p + input);
        return;
      }

      /* Save? Y/N asked by ^X when the buffer is dirty */
      if (mode === "yn") {
        if (input === "n" || input === "N") {
          setMode("edit");
          setMsg("Exit cancelled - keep editing, ^S saves");
          return;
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

      /* help overlay: ^G */
      if (help) {
        if (key.escape || key.return || (key.ctrl && input === "g")) setHelp(false);
        return;
      }

      /* Ctrl+letter - the GNU Nano block */
      if (key.ctrl && input.length === 1) {
        const c = input.toLowerCase();
        if (c === "s") return void save();
        if (c === "x") return tryExit();
        if (c === "k") return cutLine();
        if (c === "u" || c === "y") return paste();
        if (c === "d") return deleteChar();
        if (c === "a") {
          setCol(0);
          setColStart(0);
          setMsg("");
          return;
        }
        if (c === "e") {
          const len = (lines[row] ?? "").length;
          setCol(len);
          setColStart(Math.max(0, len - VIEW_W + 1));
          setMsg("");
          return;
        }
        if (c === "w") {
          setMode("find");
          setPromptBuf("");
          setMsg("");
          return;
        }
        if (c === "v") return page(1);
        if (c === "z") return undo();
        if (c === "r") {
          setMode("read");
          setPromptBuf("");
          setMsg("");
          return;
        }
        if (c === "g") {
          setHelp(true);
          setMsg("");
          return;
        }
        return; // ^C stays with the app's own quit handler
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
        setColStart(0);
        setMsg("");
        return;
      }
      if (key.end) {
        const len = (lines[row] ?? "").length;
        setCol(len);
        setColStart(Math.max(0, len - VIEW_W + 1));
        setMsg("");
        return;
      }
      if (key.pageUp) return page(-1);
      if (key.pageDown) return page(1);
      if (key.return) return insertNewline();
      if (key.backspace || key.delete) return backspace();
      if (key.tab) return insertText("  ");
      if (input && !key.meta) insertText(input); // typing and pastes (a paste arrives as one event)
    },
    { isActive: true },
  );

  /* keep the viewport and the horizontal scroll aligned with the cursor */
  const lineLen = (lines[clampIndex(row, lines.length)] ?? "").length;
  const effCol = Math.min(col, lineLen);
  const effStart =
    effCol < colStart ? effCol : effCol >= colStart + VIEW_W ? Math.max(0, effCol - VIEW_W + 1) : colStart;

  const first = Math.max(0, Math.min(row - Math.floor(body / 2), Math.max(0, lines.length - body)));
  const shown = lines.slice(first, first + body);

  const statusLine =
    mode === "find"
      ? `Find: ${promptBuf}${promptBuf ? " · Enter - next · Esc - cancel" : " (type, Enter)"}`
      : mode === "read"
        ? `Read a file into the buffer: ${promptBuf} · Enter - insert · Esc - cancel`
        : mode === "yn"
          ? "Save modified buffer? (Y/N, default Y) · Enter = Y · n/Esc = keep editing"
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
      {help ? (
        <Box flexDirection="column">
          {HELP_LINES.slice(0, Math.max(3, body)).map((l, i) => (
            <Text key={i} dimColor wrap="truncate-end">
              {l}
            </Text>
          ))}
        </Box>
      ) : (
        <Box flexDirection="column">
          {shown.map((ln, i) => {
            const idx = first + i;
            const isCur = idx === row;
            const line = lines[idx] ?? "";
            const slice = line.slice(effStart, effStart + VIEW_W);
            const curAt = isCur ? effCol - effStart : -1;
            return (
              <Box key={idx}>
                <Text bold={isCur} dimColor={!isCur}>
                  {`${String(idx + 1).padStart(numW)} `}
                </Text>
                <Text wrap="truncate-end">
                  {curAt >= 0 ? (
                    <>
                      {slice.slice(0, Math.max(0, curAt))}
                      <Text inverse>{line.slice(effCol, effCol + 1) || " "}</Text>
                      {line.slice(effCol + 1, effStart + VIEW_W)}
                    </>
                  ) : (
                    slice
                  )}
                </Text>
              </Box>
            );
          })}
        </Box>
      )}
      {statusShown && !help ? (
        <Text bold wrap="truncate-end">
          {statusLine}
        </Text>
      ) : null}
      {help ? (
        <Hint>Esc / ^G / Enter - back to the buffer</Hint>
      ) : mode === "edit" ? (
        <Hint>
          {EDIT_HINTS[0]}
          {"\n"}
          {EDIT_HINTS[1]}
        </Hint>
      ) : null}
    </Box>
  );
}
