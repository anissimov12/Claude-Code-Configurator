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
      "Version jumped 0.3.34 -> 0.5.0: 0.3.35 and 0.4.x never shipped alone",
      "Auth: one key path now (apiKeyHelper, not env), so Claude Code's both-keys-set warning is gone; every save re-tidies settings.json",
      "System Prompt Replacer (NEW): the router replaces Claude Code's prompt and records the live one; nano-style editor, Lean copy",
      "Claude Desktop Router (BETA): one stable fake claude-... ID per model, any provider or custom ID",
      "Extra (plugins) (NEW): a main-menu screen for ccfg's plugins shipped in plugins/ (the app's own marketplace): Enter - install/on/off, d - delete",
      "context-counter and auto-continue (NEW): -IM_END- as the last token ends the work, /autocontinue switches the check, cap 30",
      "Plugins ride Claude Code's own claude plugin CLI (v2.1.318): the registry stays Claude Code's, the source resolves from the binary's own location; ccfg --plugins-probe",
      "Context API for plugins (NEW): GET /v1/context answers the live model context (real window + real fill); context-counter draws (used/total) from it",
      "Router scales usage to the model's real window (200k, or 1M for a [1m] row): hot reload, no restart",
      "Dropped CLAUDE_CODE_MAX_CONTEXT_TOKENS and CLAUDE_CODE_DISABLE_1M_CONTEXT (ccfg clears them)",
      "Claude Tools Hooker (renamed from Claude Tools Enable): risky rows carry their own ⚠, off! mark and reason; ToolSearch under \"Disabling is not recommended\"",
      "Log system prompts moved from the Router screen into Claude Tools Hooker - it sits next to the import that reads that log",
      "auto-continue also runs in the Claude Code extension (VS Code, JetBrains); context-counter is terminal-only (no hint line to draw on)",
      "auto-continue: the re-prompt is English on every surface (one contract for local and cloud models); each check draws its own chat row (a ring of 3: the last checks stay, the history does not pile up) - (checking) -> (done/continue), blank row above; -IM_END- is stripped from the drawn answer, like a thinking block",
      "auto-continue in the extension: the chat row is not drawn there, so the verdict lands as a notification-bar line (the toast's scrollback form) - the check is heard on that surface too",
      "auto-continue: compact notice - the status line under the prompt shows 'auto-continue: checking…' while a check runs; the continuation step's 'Thought for Ns' thinking row is dropped from the chat",
      "Fixed auto-continue: the cap 30 is spent only by the person's prompts - the re-prompt, task notifications and other injected meta prompts no longer renew it; a session parked on scheduled wakes (/loop, cron) passes the stop by (the wake ends it); -IM_END- is stripped from the drawn reply's tail only (an answer quoting the marker keeps it); the verdict rows are the prompt's own - the person's next prompt clears them and the ring rewinds (the indicator stops stacking through the chat)",
      "Fixed context-counter: a background haiku call no longer snaps the main fill to its record (the meter stopped blinking to the haiku figure mid-turn); a 1M riding the context-1m beta header (no [1m] in the name) scales by the router's own scale from /v1/context, not kOf alone; the fresh-session breakdown seed is no longer divided by k (it is the engine's own estimate, not a router-scaled figure) - the prefill line stops inflating past the window (412k/393k shapes)",
      "Fixed: streamed tool calls no longer lose their arguments (parts sent whole)",
      "Fixed Claude Desktop Router: a stale claude-<hash> with the mode off answers a clear error instead of falling through to another provider's default model; edited rows keep their old IDs (ids in router.json, listed by /v1/models too); refusals (bad token, unknown route, unknown ID) now land in router.log as REFUSED lines",
      "Fixed Claude Desktop Router: Claude Code Desktop appends /v1/messages itself, so a Gateway base URL typed as \".../v1\" landed on /v1/v1/messages (the app showed it as \"There's an issue with the selected model…\") - such paths are served now and hinted once in the log; the screen gained a Copy Gateway URL row (the exact base URL to paste, no /v1) with the port editable on it (→), the same editor as Router -> Port",
      "Fixed model lists: every provider is asked at once (the Add model screen waited for the slowest one), refused providers stay listed with their custom-ID row instead of vanishing, the /models timeout is 15 s with one retry, and probing a slash-named model (\"deepseek/deepseek-chat\") reads its window now (encodeURIComponent, not encodeURI)",
      "Fixed: the router starts when run from source under Node; slow starts too",
      "Damaged router.json falls back to router.json.bak, not to \"no providers\"",
      "Autostart/stop: the toggle keeps the Autostart row, the PID fallback skips this process",
      "Settings: (NEW) badges off Default permission mode and Disable auto mode; the ✓/✗ line self-clears",
      "Support for Claude Code v2.1.318; README: install (npm), developer section",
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

/* settings.json top-level "attribution" (not env): the empty strings and false drop Claude
 * Code's own watermarks - the Co-Authored-By line in commit messages, the "Generated with
 * Claude Code" footer in PR descriptions, and the cloud session URL. Turning it off deletes
 * the key, so Claude Code's defaults come back; a partial key the user wrote himself is not
 * touched by the off path unless it is exactly the shape this app writes. */
export function withAttribution(cfg: Json, on: boolean): Json {
  const next: Json = structuredClone(cfg);
  if (on) next.attribution = { commit: "", pr: "", sessionUrl: false };
  else if (isAttributionOff(cfg)) delete next.attribution;
  return next;
}

/** true only when the key is exactly the blank shape this app writes */
export function isAttributionOff(cfg: Json): boolean {
  const a = cfg.attribution;
  return !!a && a.commit === "" && a.pr === "" && a.sessionUrl === false;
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
