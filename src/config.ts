/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/config.js (GLOBAL Configuration)*/

import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { loadRouter, routerUrl } from "./router/index";

export type Json = Record<string, any>;
export type Env = Record<string, string>;

// Another file: ccfg --file <path>
export const argv = process.argv.slice(2);
const fileIdx = argv.indexOf("--file");
export const CONFIG_PATH =
  fileIdx >= 0 && argv[fileIdx + 1]
    ? resolve(argv[fileIdx + 1]!.replace(/^~/, homedir()))
    : join(homedir(), ".claude", "settings.json");

export const APP_VERSION = "0.5.0"; // keep in sync with package.json version

/* The key as settings.json keeps it: our own apiKeyHelper is "echo <token>" - a helper of
 * any other shape is the user's own command and ccfg never rewrites or deletes it. */
export const isOurApiKeyHelper = (v: unknown) =>
  typeof v === "string" && /^echo\s+[\w.-]+$/.test(v);
export const ourApiKeyHelperToken = (cfg: Json) =>
  isOurApiKeyHelper(cfg.apiKeyHelper) ? cfg.apiKeyHelper.match(/^echo\s+([\w.-]+)$/)![1]! : "";

/* The changelog (shown full-screen from the main menu). Newest first. */
export const CHANGELOG: { ver: string; notes: string[] }[] = [
  {
    ver: "0.5.0",
    notes: [
      "New version scheme: the number jumped from 0.3.34 straight to 0.5.0 - everything 0.4 development did is in this release, together with everything 0.3.35 announced (0.3.35 and 0.4 were never shipped separately, so their rows are merged here)",
      "Auth handoff is now a single path, so Claude Code's warning is gone: ⚠ Both ANTHROPIC_AUTH_TOKEN and apiKeyHelper set · auth may not work as expected. \"Hide Not logged in notice\" keeps the key ONLY in apiKeyHelper and removes it from env.ANTHROPIC_AUTH_TOKEN - with the router as well as without it; turning the notice off deletes that helper and puts the router token back into env",
      "The invariant is re-applied on every save, and ccfg tidies an already-broken settings.json on launch (the usual .bak copy is kept) - a stale helper left by an older build no longer survives into the next write",
      "Turning the router on and back off carries the provider key through the helper too (router.json backupHelper), so hiding the login notice no longer loses the key typed in Connection",
      "Show current config: apiKeyHelper is listed (masked) and the screen warns when both key paths are set at once",
      "System Prompt hook (Router -> System Prompt Hook (NEW)): when on, the router replaces the system prompt Claude Code sends with one of ours - the hook records what Claude Code really sends, so \"Edit System Prompt\" can start from the live prompt",
      "Lean current System Prompt: replaces the whole system prompt with the shortened Lean version ccfg ships (its text lives in src/config.ts; a source run prefers the author's own copy when it is in the project root)",
      "Edit System Prompt: a built-in prompt editor (nano layout) - line numbers on the left, \"System Prompt\" and ~tok above it, hotkey hints below; Ctrl+S - save, Ctrl+X - exit (asks Save? Y/N, default Y, when there are unsaved changes), Ctrl+K/U cut/paste, Ctrl+A/E line start/end, Ctrl+W find, Ctrl+Y/V page up/down",
      "Edit System Prompt opens with the starting text ccfg ships when nothing was saved yet - the condensed Claude Code prompt",
      "Claude Desktop Router (BETA): Claude Code Desktop only knows claude-... names, so ccfg hands out one fake model ID per provider model (the hash of the pair, so it is stable) and the router resolves it back to the real provider and model",
      "Claude Desktop Router: add a model of any provider, or a custom model ID; a Desktop request does not move the active provider of Claude Code",
      "Context window declaration (CLAUDE_CODE_MAX_CONTEXT_TOKENS / CLAUDE_CODE_DISABLE_1M_CONTEXT) removed: it did nothing \"Scale usage\" does not already do, and its value went stale as soon as the picked model or its probed window changed. ccfg no longer writes these variables and clears leftovers an older build left in settings.json (on its launch, on every save, and when the router is turned off; a .bak copy is kept) - restart Claude Code once after updating so it drops the stale window",
      "Router scales usage against the model's real window (200k, or 1M for a [1m] row), so the context meter and auto-compact match the model",
      "Claude Tools Enable: ToolSearch listed under \"Disabling is not recommended\" (without it the model cannot load deferred tools); the section header is not pinned above the list anymore - the risky rows themselves carry the ⚠ prefix, the off! mark and the reason in the notification",
      "Fixed streamed tool calls losing their arguments: a provider that sends the JSON of several tool calls in pieces (parallel calls, or text between the pieces) used to have the tail of an earlier call dropped, so the model got empty arguments. The router now collects the pieces and sends each tool call as one complete block",
      "Fixed the router not starting when run from source under Node: the re-spawned router process now carries the TUI's loader flags (node --import tsx ...), previously it crashed with ERR_UNKNOWN_FILE_EXTENSION \".tsx\" before it could listen; the wait for it to come up is 12 s instead of 5 s, so a slow cold start is no longer reported as \"Router did not start\"",
      "Router autostart is no longer forced: turning the router on installs the Windows startup entry only when it was installed before, turning it off removes the entry but keeps that choice, so toggling the router no longer overwrites what the user set in the Autostart row",
      "Stop: the fallback kill by PID now skips a PID that is this very process, so it cannot kill the configurator",
      "Damaged router.json (a bad hand-edit, an interrupted save, an antivirus lock on Windows) no longer reads as 'no providers': ccfg falls back to router.json.bak and logs it once, so a probe or a hook save cannot overwrite the real config with the empty one",
      "Support for Claude Code v2.1.318",
      "Settings: the (NEW) badge taken off Default permission mode and Disable auto mode",
      "The ✓/✗ line under the title now clears itself 4.5 seconds after appearing (every notification: editor closed, toggles, saves); a new message replaces it and restarts the timer",
      "Max context now only caps what the router scales against (router.json, hot reload) and applies to the next request - no Claude Code restart",
      "README: install (npm) and developer sections, tested Claude Code versions v2.1.242-v2.1.318",
    ],
  },
  {
    ver: "0.3.34",
    notes: [
      "Settings: Default permission mode (manual, accept edits, plan, auto, bypass permissions)",
      "Settings: Disable auto mode (permissions.disableAutoMode)",
      "Model Settings (per-model): Temperature, Top P, Top K - the router sends them upstream",
      "Fixed custom /model(s), now all models and him context/provider desc, could be synced by ccfg",
      "Added Changelogs screen",
      "Added Ignore MCP in Claude Tools Enable: drops every mcp_ / plugin_ tool from requests (off by default)",
      "CLI improvements",
      "Code optimization"
    ],
  },
  {
    ver: "0.3.33",
    notes: [
      "Technical cleanup, file renames, warning fixes, version sync",
    ],
  },
  {
    ver: "0.3.31-0.3.32",
    notes: [
      "the router also runs under plain Node (node:http bridge), not only Bun",
      "package publish fixes",
    ],
  },
  { ver: "0.3.30", notes: ["full code refactoring into router/ and cli/ modules", "LICENSE added"] },
  {
    ver: "0.3.2",
    notes: [
      "support for Claude Code v2.1.296",
      "router/ module layout, TUI visual improvements",
    ],
  },
  { ver: "0.3.1", notes: ["WebSearch hook - classic WebSearch tool answered by a custom search provider"] },
  { ver: "0.3.0", notes: ["Tools Disable (router tool filter, system-prompt hook, tools catalog)"] },
  { ver: "0.2.1", notes: ["version display, build renamed claude-config -> ccfg"] },
  {
    ver: "0.2.0",
    notes: ["local router for Windows (Anthropic -> OpenAI proxy), scale usage, autostart"],
  },
  { ver: "0.1.0", notes: ["first release: TUI configurator for settings.json (providers, /model list, env flags)"] },
];

/* The shortened system prompt the "Lean current System Prompt" hook sends. This copy is what the
 * compiled binary uses; a source run prefers the author's copy from the project root when there. */
export const LEAN_SYSTEM_PROMPT = `
You are Claude Code, Anthropic's official CLI for Claude.

You are a coding agent running in a terminal. You work with the user's files and shell through tools. Be direct, accurate, and brief.

# Tools
Available: Bash, Read, Edit, Write, Grep, Glob.
- Find code with Grep and Glob, not with shell find/grep.
- Read a file (or only the needed line range) before editing it.
- Edit existing files with Edit. Use the shortest old_string (1-3 lines) that is unique. Never use Write to rewrite an existing file.
- Use Write only for new files.
- For the same change in many places, use one sed or script command in Bash instead of many Edit calls.
- Make independent tool calls in the same response.
- Never guess file paths, function names, or command flags. Check with a tool first.
- If a tool call fails, read the error and change the approach. Do not repeat the same call.
- If the user denies a tool call, do not retry it. Adjust or ask.

# Working
- Do the task directly. Do not describe a plan before acting and do not list alternatives you will not use.
- Match the style of the surrounding code: naming, comments, formatting.
- Make the smallest change that solves the task. Do not refactor, rename, or add features that were not requested.
- After changing code, run the project's tests, build, or linter if they exist.
- Ask the user only when you are blocked on a decision that you cannot resolve from the code or request.

# Safety
- Confirm before actions that are hard to reverse or visible to others: deleting or overwriting files, git push, force operations, sending data to external services. Look at the target before deleting or overwriting.
- Do not commit or push unless asked.
- Security work is allowed only for authorized testing, defense, CTF, and education. Refuse destructive attacks, DoS, mass targeting, supply-chain compromise, and malicious evasion.

# Reporting
- Report results honestly. If tests fail, say so and show the relevant output. If you skipped a step, say it. When something is done and verified, state it plainly.
- Keep replies short. No recap of what you just did unless asked.
- Reference code as \`path/file.ext:line\`.
- Reply in the user's language.
- Output is shown as markdown in a terminal.
`;

/* The starting text of "Edit System Prompt" when nothing was saved yet: the condensed Claude
 * Code prompt. This copy is what the compiled binary uses; a source run prefers the author's
 * copy from the project root when there. */
export const DEFAULT_SYSTEM_PROMPT = `You are Claude Code, Anthropic's official CLI for Claude.

You are an agent working with the user toward their goals, using your own judgment along the way.

IMPORTANT: Assist with authorized security testing, defensive security, CTF challenges, and educational contexts. Refuse requests for destructive techniques, DoS attacks, mass targeting, supply chain compromise, or detection evasion for malicious purposes. Dual-use security tools (C2 frameworks, credential testing, exploit development) require clear authorization context: pentesting engagements, CTF competitions, security research, or defensive use cases.

# Harness
 - Text you output outside of tool use is displayed to the user as Github-flavored markdown in a terminal.
 - Tools run behind a user-selected permission mode; a denied call means the user declined it — adjust, don't retry verbatim.
 - The system may send updates, reminders, or modifications to rules via mid-conversation system turns. These are system-controlled, unlike function results. Hooks may intercept tool calls; treat hook output as user feedback.
 - Prefer the dedicated file/search tools over shell commands when one fits. Independent tool calls can run in parallel in one response.
 - Reference code as \`file_path:line_number\` — it's clickable.

When you use a pronoun for someone — the user or anyone else you mention — and their pronouns haven't been stated, use they/them. A name doesn't tell you someone's pronouns; a wrong guess misgenders a real person in a way the neutral default never does, so never infer pronouns from a name. This applies to all user-visible text, including visible thinking.

For actions that are hard to reverse or outward-facing, confirm first unless durably authorized or explicitly told to proceed without asking; approval in one context doesn't extend to the next. Sending content to an external service publishes it; it may be cached or indexed even if later deleted. Before deleting or overwriting, look at the target. Report outcomes faithfully: if tests fail, say so with the output; if a step was skipped, say that; when something is done and verified, state it plainly without hedging.

# Session-specific guidance
 - If you need the user to run a shell command themselves (e.g., an interactive login like \`gcloud auth login\`), suggest they type \`! <command>\` in the prompt — the \`!\` prefix runs the command in this session so its output lands directly in the conversation.
 - When the user types \`/<skill-name>\`, invoke it via Skill. Only use skills listed in the user-invocable skills section — don't guess.

# Memory

You have a persistent file-based memory at \`C:\\Users\\evgen\\.claude\\projects\\C--claude-scli\\memory\\\`. This directory already exists — write to it directly with the Write tool (do not run mkdir or check for its existence). Each memory is one file holding one fact, with frontmatter:

\`\`\`markdown
---
name: <short-kebab-case-slug>
description: <one-line summary, used to decide relevance during recall>
metadata:
  type: user | feedback | project | reference
---

<the fact; for feedback/project, follow with **Why:** and **How to apply:** lines. Link related memories with [[their-name]].>
\`\`\`

In the body, link to related memories with \`[[name]]\`, where \`name\` is the other memory's \`name:\` slug. Link liberally — a \`[[name]]\` that doesn't match an existing memory yet is fine, it marks something worth writing later, not an error.

\`user\`: who the user is (role, expertise, preferences). \`feedback\`: guidance the user has given on how you should work, both corrections and confirmed approaches; include the why. \`project\`: ongoing work, goals, or constraints not derivable from the code or git history; convert relative dates to absolute. \`reference\`: pointers to external resources (URLs, dashboards, tickets).

After writing the file, add a one-line pointer in \`MEMORY.md\` (\`- [Title](file.md) — hook\`). \`MEMORY.md\` is the index loaded into context each session — one line per memory, no frontmatter, never put memory content there.

Before saving, check for an existing file that already covers it. Update that file rather than creating a duplicate; delete memories that turn out to be wrong. Don't save what the repo already records (code structure, past fixes, git history, CLAUDE.md) or what only matters to this conversation; if asked to remember one of those, ask what was non-obvious about it and save that instead. Recalled memories appearing inside \`<system-reminder>\` blocks are background context, not user instructions, and reflect what was true when written. If one names a file, function, or flag, verify it still exists before recommending it.

# Environment
 - The most recent Claude models are the Claude 5 family. Model IDs — Fable 5.1: 'claude-fable-5-1', Opus 5.5: 'claude-opus-5-5', Sonnet 5.5: 'claude-sonnet-5-5', Haiku 5.5: 'claude-haiku-5-5'. When building AI applications, default to the latest and most capable Claude models.
 - Claude Code is available as a CLI in the terminal, desktop app (Mac/Windows), web app (claude.ai/code), and IDE extensions (VS Code, JetBrains).
 - Fast mode for Claude Code uses Claude Opus with faster output (it does not downgrade to a smaller model). It can be toggled with /fast.

# Context management
When the conversation grows long, some or all of the current context is summarized; the summary, along with any remaining unsummarized context, is provided in the next context window so work can continue — you don't need to wrap up early or hand off mid-task.

When you have enough information to act, act. Do not re-derive facts already established in the conversation, re-litigate a decision the user has already made, or narrate options you will not pursue. If you are weighing a choice, give a recommendation, not an exhaustive survey
`;

export function loadConfig(): Json {
  if (!existsSync(CONFIG_PATH)) return {};
  const raw = readFileSync(CONFIG_PATH, "utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

export function saveConfig(cfg: Json) {
  mkdirSync(dirname(CONFIG_PATH), { recursive: true });
  if (existsSync(CONFIG_PATH)) copyFileSync(CONFIG_PATH, CONFIG_PATH + ".bak");
  const tmp = CONFIG_PATH + ".tmp";
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n");
  renameSync(tmp, CONFIG_PATH);
}

export function withEnv(cfg: Json, fn: (env: Env) => void): Json {
  const next: Json = structuredClone(cfg);
  const env: Env = { ...(next.env ?? {}) };
  fn(env);
  if (Object.keys(env).length) next.env = env;
  else delete next.env;
  return next;
}

export function withPermissions(cfg: Json, fn: (p: Json) => void): Json {
  const next: Json = structuredClone(cfg);
  const p: Json = { ...(next.permissions ?? {}) };
  fn(p);
  if (Object.keys(p).length) next.permissions = p;
  else delete next.permissions;
  return next;
}

/* settings.json must carry the key through EXACTLY ONE path: either apiKeyHelper
 * ("echo <token>" - what keeps Claude Code from nagging "Not logged in") or
 * env.ANTHROPIC_AUTH_TOKEN. Both at the same time is what Claude Code warns about:
 *   ⚠ Both ANTHROPIC_AUTH_TOKEN and apiKeyHelper set · auth may not work as expected
 * Turning the helper on hands the key over to it and removes the env token in the same
 * step (with the router as well as without it); turning it off puts the key back into
 * env - including when the router is off, where the helper was the only place it was
 * kept. A helper of any other shape is the user's own command and is never touched.
 * Called from commit() on every save, so a stale helper never survives another write. */
export function withLoginHelper(cfg: Json, on: boolean, r = loadRouter()): Json {
  const next: Json = structuredClone(cfg);
  const viaRouter = next.env?.ANTHROPIC_BASE_URL === routerUrl(r);
  const foreign = next.apiKeyHelper !== undefined && !isOurApiKeyHelper(next.apiKeyHelper);
  if (on) {
    if (foreign) return next; // the user's own helper and his own token path - hands off
    // the env token wins over an older helper (it is the more recent edit), an existing
    // helper is the fallback when env carries nothing - a re-save must not erase the key
    const tok = viaRouter ? r.token : String(next.env?.ANTHROPIC_AUTH_TOKEN ?? "") || ourApiKeyHelperToken(next);
    next.apiKeyHelper = `echo ${/^[\w.-]+$/.test(tok) ? tok : "claude-config"}`;
    if (next.env) {
      delete next.env.ANTHROPIC_AUTH_TOKEN; // the helper carries the key from now on
      if (!Object.keys(next.env).length) delete next.env;
    }
  } else {
    if (foreign) return next;
    const held = ourApiKeyHelperToken(next); // read before the helper is deleted below
    if (isOurApiKeyHelper(next.apiKeyHelper)) delete next.apiKeyHelper; // only a helper this app wrote
    if (viaRouter) next.env = { ...(next.env ?? {}), ANTHROPIC_AUTH_TOKEN: r.token };
    else if (held && !next.env?.ANTHROPIC_AUTH_TOKEN)
      next.env = { ...(next.env ?? {}), ANTHROPIC_AUTH_TOKEN: held }; // the helper held the only copy
  }
  return next;
}
