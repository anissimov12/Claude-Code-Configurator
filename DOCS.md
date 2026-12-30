# Docs — Claude Code Configurator (`ccfg`)

This document explains what is **not visible in the interface**: how every screen works, what the
non-obvious toggles mean, which files get created, what needs a Claude Code restart, and how to
connect Claude Code Desktop to the local router.

- Doc version: matches `ccfg` **0.5.2**
- Tested Claude Code versions: **v2.1.242 – v2.1.335+** (tested on v2.1.335) (see `claude.req.version`)
- License: PolyForm Noncommercial 1.0.0 — noncommercial use only

---

## Contents

1. [Install and run](#1-install-and-run)
2. [Files the program creates](#2-files-the-program-creates)
3. [Main menu](#3-main-menu)
4. [⇉ Connection — direct provider (no router)](#4--connection--direct-provider-no-router)
5. [⇄ Router — every item explained](#5--router--every-item-explained)
6. [≅ Models (/models) — the model list](#6--models-models--the-model-list)
7. [Claude Tools Hooker (BETA)](#7-claude-tools-hooker-beta)
8. [WebSearch Hook](#8-websearch-hook)
9. [Scale usage and context window](#9-scale-usage-and-context-window)
10. [Claude Desktop Router (BETA)](#10-claude-desktop-router-beta)
11. [Connecting Claude Code Desktop manually](#11-connecting-claude-code-desktop-manually)
12. [⚙ Settings (for claude)](#12--settings-for-claude)
13. [✚ Extra (plugins)](#13--extra-plugins)
14. [What needs a Claude Code restart](#14-what-needs-a-claude-code-restart)
15. [Diagnostics](#15-diagnostics)
16. [Limitations and known bugs](#16-limitations-and-known-bugs)
17. [Architecture (for people editing the code)](#17-architecture-for-people-editing-the-code)
18. [Data and privacy](#18-data-and-privacy)

---

## 1. Install and run

### Published package

```bash
npm install -g @myryafka/claude-config
ccfg
```

### From source

```bash
npm install
npm start          # run under Bun  (bun run src/core.tsx)
npm run dev        # run under Node (node --import tsx src/core.tsx)
npm run build      # compile the binary → bin/ccfg (bin/ is gitignored)
npx tsc --noEmit   # type-check (the project has no test suite)
```

### Command-line arguments

| Argument | What it does |
| --- | --- |
| `ccfg` | Open the TUI |
| `ccfg --file <path>` | Work with a different `settings.json` file (for example a project's own). `~` in the path is expanded |
| `ccfg --router` | Start **only** the router, no TUI (headless mode) |
| `ccfg --plugins-probe` | Print as JSON which plugins folder this build resolves and what the Claude Code registry says, then exit (diagnostic for plugin problems) |

> `--router` is what Windows autostart and the `Router` toggle in the TUI run. You rarely start
> it by hand: the TUI starts and stops the router process itself.

### Requirements

- An interactive terminal (TTY). Without one the app exits with
  "An interactive terminal (TTY) is required".
- Node.js or Bun. The router works under both (`Bun.serve` and a `node:http` bridge).

---

## 2. Files the program creates

Everything lives in `~/.ccfg/` — the same folder the installer puts `bin/` and `plugins/` into
(except `settings.json` itself, which stays in `~/.claude/`). `CCFG_DATA_DIR` points the data
folder elsewhere (the tests use it, so a test run never touches the real config). The data is
split into folders so the root stays a handful of files instead of one solid sheet: `data/` is
what the router learns, `logs/` the journals, `runtime/` the Windows-only helpers. An older
build's `~/.claude-config` files are moved into their new homes on the first start (best-effort:
a file a still-running older router holds is left where it is, and the old folder itself is never
deleted).

| File | What it is | Permissions / notes |
| --- | --- | --- |
| `~/.claude/settings.json` | Claude Code settings — **this is what the TUI edits** | A `.bak` copy of the previous state is kept next to it |
| `~/.ccfg/router.json` | Router config: port, token, providers, webSearch, disabledTools, desktop, systemPrompt, **backup** | Written `0600` (it holds API keys) |
| `~/.ccfg/router.pid` | PID of the running router process | Backup way to stop it |
| `~/.ccfg/statusline.json` | the statusline plugin's settings (written by Extra → statusline) | The plugin re-reads it by mtime on every draw |
| `~/.ccfg/autocontinue.json` | auto-continue's on/off state (the plugin's own file) | Survives plugin reinstalls — see §13 |
| `~/.ccfg/logs/router.log` | Router journal: every request, model, context, timings | Above 1 MB the previous file becomes `router.log.old` |
| `~/.ccfg/logs/system-prompts.log` | The **full** system prompt and tool definitions of every request | Only when `Claude Tools Hooker → Log system prompts` is on. Above 20 MB → `.old` |
| `~/.ccfg/data/tools-catalog.json` | Every tool Claude Code has ever announced | Filled automatically from live requests |
| `~/.ccfg/data/router.active` | id of the provider the **last chosen** `/model` model belongs to | Decides where background calls (e.g. haiku) go |
| `~/.ccfg/data/update-check.json` | When ccfg last asked GitHub for a newer release and the newest tag it saw | A cache (6 h); off with `Settings → TUI → Ignore update` |
| `~/.ccfg/data/last-system-prompt.txt` | The system prompt Claude Code last sent (the System Prompt editor starts from it) | Written by the router for the main thread only; not in `router.json`, so a configurator save cannot wipe it |
| `~/.ccfg/data/probed.json` | Context windows the providers reported (provider id → model → tokens) | Written by the router; a manual window always wins |
| `~/.ccfg/data/tok-factors.json` | Learned per-model chars→tokens factors of the router's estimates | Written by the router as it learns |
| `~/.ccfg/runtime/tray.ps1` | The Windows tray icon script | Rewritten each time the router starts it |
| `~/.ccfg/runtime/autostart.vbs` | Hidden launcher for Windows autostart | UTF-16 LE + BOM so non-ASCII profile paths survive |

All writes are **atomic**: `.tmp` first, then rename. A `.bak` with the previous state stays next
to `settings.json` and `router.json`.

The Lean prompt and the starting text of "Edit System Prompt" ship embedded in `src/config.ts`
(what the compiled binary uses); running from source also picks up the author's copies in the
project root when they are there — see §5.4.

---

## 3. Main menu

| Item | What it opens |
| --- | --- |
| `⇄ Router` | The router screen: on/off, providers, port, hooks, autostart |
| `⇉ Connection` | Direct provider with an Anthropic-compatible API (no router) |
| `≅ Models (/models)` | The model list shown in Claude Code's `/model` |
| `⚙ Settings (for claude)` | Permissions, privacy, context limits, env flags |
| `✚ Extra (plugins)` | ccfg's plugin marketplace: install, on/off, delete — see [§13](#13--extra-plugins) |
| `≡ Changelog` | Version history (full-screen scroll) |
| `♥ Credits` | The last row: full-screen credits with the author and the donation addresses (any key closes). `←`/`→` switch the row to `Show current config` and back; the choice is remembered in `router.json` (`ui.configRow`); a fresh install shows Credits |
| `⭳ Update to vX.Y.Z` | Appears as the very last row only when a newer release exists — see [Updates](#updates) |
| `Show current config` | Read-only view of `env` and `modelPicker` from `settings.json` (the same last row, after `←`/`→`) |

### Updates

On start ccfg asks GitHub Releases (one anonymous request, in the background, at most every 6 hours; it sends
nothing about you) for the newest published release whose tag is exactly `vX.Y.Z` (drafts, pre-releases and
other tag shapes are ignored) and compares it with its own version number by number (`0.5.10` is newer than
`0.5.9`). Offline or rate-limited, it simply says nothing.

When a newer release exists the title of the main menu reads `Claude Code Configurator · v0.5.2 · ↑ v0.5.3 available`
and the last row becomes `⭳ Update to v0.5.3`. It opens a confirm screen; nothing runs before you choose
`Update now`. What it does follows how ccfg was installed:

| Installed with | Update |
| --- | --- |
| the **GitHub script** (`install.ps1` / `install.sh`, binary in `<home>/bin`) | downloads the installer of **that release** (a release asset, pinned to its tag) and runs it into the same folder; it verifies the checksums itself. A running Router keeps the old version until restarted |
| **npm** (`@myryafka/claude-config`) | `npm install -g @myryafka/claude-config@X.Y.Z`. On Windows a running exe cannot be replaced, so the Router is stopped and the command runs in a new window after ccfg closes |
| **source** / a build inside a repo checkout | nothing is replaced; the screen tells what to run (`git pull`, rebuild) |

`Settings → TUI → Ignore update` switches the check, the title note and the row off.

### TUI navigation (same on every screen)

| Keys | Action |
| --- | --- |
| `↑` / `↓`, `j` / `k` | Move through the list |
| `Home` / `End`, `g` / `G` | Jump to start / end |
| `→` or `Enter` | Open / toggle / confirm |
| `←` | Toggle left, or **back** |
| `Esc` | Back / cancel an edit |
| `Ctrl+C` | Quit |

Checkboxes are drawn to the **left** of the name: `[x]` on, `[ ]` off. Values on the right are
the current state (e.g. `3456` for the port).

After a save the `✓` / `✗` line under the config path names what changed. It **clears itself 4.5
seconds after appearing** (including lines like `✓ System Prompt editor: closed`); a new message
replaces the line and restarts the timer.

---

## 4. `⇉ Connection` — direct provider (no router)

This screen edits `settings.json` directly: `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`,
`ANTHROPIC_MODEL` and the aliases `ANTHROPIC_DEFAULT_{SONNET,OPUS,FABLE,HAIKU}_MODEL`.

**Available providers:**

| Provider | Base URL | Notes |
| --- | --- | --- |
| Anthropic (official) | — | the key comes from your own subscription/login |
| OpenRouter | `https://openrouter.ai/api` | key goes to `ANTHROPIC_API_KEY` as an empty string |
| DeepSeek | `https://api.deepseek.com/anthropic` | default aliases `deepseek-chat` |
| Moonshot (Kimi) | `https://api.moonshot.ai/anthropic` | aliases `kimi-k2-turbo-preview` |
| Z.AI (GLM) | `https://api.z.ai/api/anthropic` | models must be typed by hand |
| MiniMax | `https://api.minimax.io/anthropic` | aliases `MiniMax-M2` |
| Custom Endpoint | yours | any Anthropic-compatible `/v1/messages` server |

### Form fields

- **Base URL** — the Anthropic-compatible API root, without `/v1/messages`.
- **API key** — shown masked (`sk-a…9x2`).
- **Primary model (optional)** — `ANTHROPIC_MODEL`: the default model.
- **Alias: Sonnet / Opus / Fable / Haiku** — `ANTHROPIC_DEFAULT_*_MODEL`. An empty value = the
  built-in Claude model (`claude-*`). **Important:** a third-party server may not know a
  built-in ID — then set the aliases explicitly.
- All fields empty + `✔ Save` on Anthropic (official) = a **full reset** to the official API.

> **The router owns these keys while it is on.** If the `Router` toggle is on,
> `ANTHROPIC_BASE_URL` belongs to the router, and saving a provider here refuses with
> "Router is on and owns ANTHROPIC_BASE_URL - turn it off first". Turn the router off first.

---

## 5. `⇄ Router` — every item explained

The status line under the title shows `● running` / `○ stopped`, the port, and whether autostart
is installed. The `●` marker next to a provider means "the provider of the chosen model".

### 5.1 `Router` — on/off

**Turning it on:**

1. At least one provider is required (otherwise "Add a provider first").
2. The current `ANTHROPIC_*` values from `settings.json` are saved into `router.json → backup`;
   if the key lived in `apiKeyHelper` instead, its token is saved into `backupHelper`.
3. `settings.json` gets `ANTHROPIC_BASE_URL=http://127.0.0.1:3456` and the router token (after
   that the save is normalized to ccfg's single key path — see §12).
4. The router process is started separately (through `wscript`, so no window ever flashes).
5. Windows autostart: the startup entry is written **only when the user already wanted it** (the
   Autostart row is on, or an entry from an older build already exists). Toggling the router no
   longer overrides that choice; without an entry the router still comes up as a hidden process.

**Turning it off:**

1. First `settings.json` goes back to its old form (no "dead port" left in the config; the
   provider key comes back from `backup`/`backupHelper` onto the single path the `Hide` flag says).
2. Then `backup`/`backupHelper` are removed, the router process is stopped, the startup entry is
   removed (your Autostart choice itself is remembered and restored when the router goes on).

> **Restart Claude Code after turning the router on or off** — it reads `settings.json` at launch.

### 5.1a `Claude via subscription` (NEW) — Claude models on your own login

Mixed mode: **Claude models go to Anthropic on your own subscription (Pro/Max/Team/Enterprise);
`provider,model` rows still go to the router's providers.** Off by default; needs a Claude login
(`claude` signed in — ccfg reads `~/.claude/.credentials.json`, so on macOS, where the login lives
in the keychain, the row cannot find it).

- **What changes in `settings.json`** (while the router is on): no key of ours at all — no
  `ANTHROPIC_AUTH_TOKEN`, no `apiKeyHelper` (either would put Claude Code on key auth and drop
  the login). `ANTHROPIC_BASE_URL` is still the router; the router is told apart by a header Claude
  Code adds to every request through `ANTHROPIC_CUSTOM_HEADERS`: `x-ccfg-token: <router token>`.
  Your own header lines stay; turning the router off removes only ours. `Hide "Not logged in"
  notice` has nothing to hide here (you are logged in) and does nothing in this mode.
- **Which requests pass through**: a bare Claude name — `sonnet` / `opus` / `haiku` / `claude-…`,
  also with `[1m]` — and `count_tokens` and any other `/v1/…` / `/api/…` route Claude Code calls. The
  body and **every header go to Anthropic as they came** (only `x-ccfg-token` is dropped), the answer
  — status, rate-limit headers, SSE stream — comes back as it is. Nothing is converted, scaled,
  filtered or logged (the login token is never logged or stored). The System Prompt Replacer, Tools
  Hooker and the WebSearch hook skip these requests (Claude's own `web_search` stays Anthropic's).
- **Background `haiku` calls** (chat titles, summaries) are not a choice of their own: they follow
  the model chosen **last** — Claude → Anthropic, a provider row → that provider's `haiku` slot.
  `router.active` holds `@anthropic` while the last choice was a Claude model.
- **Statusline**: with a Claude model the usage part (`5h 23%`) is shown, the window is Claude's own;
  with a provider row it is the model's real window and no usage.
- **Limits**: the router must be running for the Claude models too (one more reason for Autostart);
  Claude Desktop fake IDs always go to their provider; `GET /v1/models` lists only the router's rows.

### 5.2 `Autostart` (Windows and Linux)

Writes a key to `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` → `ClaudeConfigRouter`,
value = the hidden launcher `wscript.exe //B //Nologo autostart.vbs` (no window at all, not even
a flash). On Linux it writes an XDG autostart entry, `~/.config/autostart/claude-config-router.desktop` (no root; GNOME, KDE, XFCE…). On macOS the item does nothing. This row is the *decision*:
`Router` on/off only *executes* it (installs on, removes the entry but remembers the wanted
state, re-installs when the choice comes back on). Changing the port re-writes the launcher so
autostart starts the router on the new port.

**`Tray icon` (Windows only)** — the router runs hidden, so on Windows it puts an icon in the
notification area (on Windows 11 new icons start in the `^` overflow: drag it out to pin it).
The menu is drawn dark and flat (a small C# renderer that PowerShell compiles at start; if that fails, the plain Windows menu appears and works the same).
Double-click or **Open ccfg** opens the TUI in a new console, **Open router log** opens
`router.log`, **Stop router** asks first and then stops the process. The icon is a hidden
`powershell.exe` (`tray.ps1`, ~40 MB) that the router starts with itself; it leaves within a second
of the router's process ending, and also when the row is switched off (it watches `router.json`).
Stopping from the tray does not restore `settings.json` — use `Router` off for that. The icon is
`ccfg.exe`'s own icon in a compiled build, `icon.ico` from a source checkout. Other OSes: no tray.

### 5.3 `Scale usage to context`

See [§9](#9-scale-usage-and-context-window). In short: the router reports token counts
**relative to the model's real window** instead of Claude Code's hardcoded 200k, so the context
bar and auto-compact land at the right moments.

### 5.4 `System Prompt Replacer` (NEW) — replacing Claude Code's prompt

Claude Code sends a huge system prompt (~25–30k tokens) on **every** request. The router can
**replace it with ours**. The saving happens per request: the provider receives a mountain of
instructions less, Claude Code sizes its context meter against the **smaller** prompt
(`count_tokens` is estimated from it too), so compaction comes later.

| Item | What it does |
| --- | --- |
| `Enable` | the hook itself: on — the router sends OUR prompt, off — Claude Code's own prompt passes through |
| `Lean current System Prompt` | applies the shortened Lean version (its text lives in `src/config.ts`), stored as `custom` |
| `Edit System Prompt` | the built-in prompt editor (GNU Nano layout) — see below; while nothing is saved yet it opens with the condensed Claude Code prompt embedded in `src/config.ts` |

**How the hook works:** the router rewrites the `system` blocks of `/v1/messages` and
`count_tokens` before sending upstream. The router also **records** the real Claude Code prompt
into `router.json → lastSeenSystemPrompt` — independently of whether the hook is on — so the
editor can start from the live text instead of a blank page. `router.log` gets a line:

```
… SYSTEMPROMPT | replaced=25321 chars -> sent=1840 chars | est_tokens=460
```

and the per-request tag carries `| system=lean` / `custom` / `claude_code` (what was sent).

It applies **immediately** (hot reload), no Claude Code restart needed.

> Replacing the prompt changes model behaviour: Claude Code's own prompt carries instructions
> about tools, memory and modes. After turning it on, check that the model still uses tools,
> planning and user questions confidently.

**The editor (`Edit System Prompt`):**

- top: `System Prompt` on the left and `~tok` on the right (rough cost, the same chars/4 formula
  as the router's reports), below it a `lines · chars · mode · line N/total` line
- line numbers on the left, the cursor is an inverted block, the window scrolls with the cursor
- bottom: the two-line GNU Nano hint bar; `^G` opens the full help sheet
- hotkeys: `^S` Save · `^X` Exit (with unsaved edits it asks `Save? Y/N`, default **Y**; `n` or
  `Esc` = leave without saving) · `^K` cut the current line · `^U`/`^Y` paste it back ·
  `^A`/`^E` start/end of line · `^D` delete the char under the cursor · `^W` find (Enter = next
  match, wraps; `Esc` cancels) · `^V` page down · `^Z` undo (step by step) · `^R` read a file
  into the buffer (path at the prompt) · `Enter` new line · `Home`/`End` · arrows · Tab inserts
  two spaces · a clipboard paste lands as one insert
- `Ctrl+C` is reserved by the terminal for ccfg's own quit — the editor never relies on it

> `Save` writes the buffer into `custom` and switches the mode to custom (if it was Lean). `Esc`
> = `^X`. Saving an empty buffer = the hook sends nothing (the prompt passes through unchanged).
> The `~tok` number and the `sending:` summary on the screen always reflect what the router
> actually sends right now.

### 5.4a `Reasoning Effort` (NEW) — `/effort` onto the model's own ladder

A provider model rarely has Claude's five effort levels, so you tell the router what each level means for
that model. `Enter` on a model opens two rows:

- **Effort Settings** - the five Claude Code levels, **Low, Medium, High, xHigh, Max**, one field each:
  type the value this model takes for it (`low`, `high`, `minimal`, ...). The same value may repeat
  (`low, low, low, high, high`), ccfg does not restrict it. A blank level takes the one below it, so a single
  value is enough for all five. All blank = nothing is sent.
- **Advanced** - fine tuning, for those who need it: the value sent when thinking is off, and the
  thinking-block limit (below).

On the model list `←/→` still pick a ready list (`low, medium, high` / `minimal, low, medium, high` /
`low, medium, xhigh` / all five); each row shows what every Claude level will send. The level Claude Code
asks for (`output_config.effort`) is sent upstream as `reasoning_effort` with the value you typed for it.
Internally the five values are stored as a ladder, lowest first, so an older, shorter ladder
(`minimal,low,medium,high`) keeps working - the levels land on it by rank:

| Claude Code | lands on |
|---|---|
| `low` | the lowest rung |
| `medium` | one above it |
| `high` | two above |
| `xhigh` | three above |
| `max` | the top rung |

A short ladder runs out at its top (`low,high` → low, high, high, high, high). A model with no values,
or a request with no effort in it, gets nothing added. Off by default; applies to the next request.
The log line of a request shows what happened: `effort=high -> medium`, `effort=high (not sent)` (no
values) or `effort=none in request` (Claude Code sent no effort for that model).

**Thinking is off.** When Claude Code turns thinking off (`thinking: {type: "disabled"}`) no rung is sent -
a rung would switch reasoning back on. If *Advanced → Value when thinking is off* is set (`none`, `off` or
`disabled`) that value goes instead; the log shows `effort=thinking off -> none`.

**Thinking-block limit** (*Advanced*). It has a
*Thinking limit parameter* (the provider's own field name, e.g. `thinking_budget_tokens`, or a dotted
path such as `reasoning.max_tokens` / `chat_template_kwargs.thinking_budget`) and an optional *limit in
tokens*. The limit is the value you typed, else the `budget_tokens` Claude Code asked for
(`thinking: {type: "enabled"}`); adaptive thinking carries no budget, so without a typed value nothing is
sent. It is always kept under the output cap (`max_tokens`, after the provider's own cap) and never sent
when thinking is off. `model`, `messages`, `stream`, `tools`, `max_tokens` and `reasoning_effort` cannot
be used as the parameter. Both the ladder and the limit follow the Reasoning Effort Router switch; the log
adds `think_budget=8000 (thinking_budget_tokens)`. Which field a provider reads is up to the provider -
check its docs.

Per-model rows here (ladder, limit) and in Model Settings are matched ignoring case and a `[1m]` suffix.

### 5.5 `Claude Tools Hooker` (BETA)

See [§7](#7-claude-tools-hooker-beta).

### 5.6 `Claude Desktop Router` (BETA)

See [§10](#10-claude-desktop-router-beta).

### 5.7 `WebSearch Hook`

See [§8](#8-websearch-hook).

### 5.8 `Providers`

The list of the router's OpenAI-compatible providers. Templates: OpenAI, OpenRouter, DeepSeek,
Groq, Together, Mistral, Gemini, Ollama (local), LM Studio (local), Custom.

**Router provider fields:**

| Field | Meaning | Where it goes |
| --- | --- | --- |
| `Name` | display name | — |
| `Base URL (up to /v1)` | the OpenAI-compatible API root; `/chat/completions` is appended automatically | `POST {base}/chat/completions` |
| `API key` | the provider key | header `Authorization: Bearer <key>` |
| `Primary model (fallback)` | the provider's default model | `models.model` |
| `Alias: Sonnet / Opus / Fable / Haiku` | bind Claude families to provider models | `models.*` |
| `Max output tokens (cap)` | a cap on `max_tokens` (e.g. `8192` for `deepseek-chat`) | `maxTokens` |

An empty alias = "use the Primary model".

**The context window** of each model is set in `≅ Models (/models)` — the row form has a
`Context window (tokens, empty = auto)` field and a `⟳ Ask provider for context window` button.

**Sampling** (`Temperature`, `Top P`, `Top K`) is set per model:
`≅ Models (/models)` → row → `⚗ Model Settings`. These values **override** what Claude Code sent
and go upstream as-is.

> Not every provider supports `top_k` / `top_p` — some ignore them, some reject the request. For
> OpenAI `o*`/`gpt-5*` models the router sends no custom sampling at all (reasoning models
> reject it).

### 5.9 `Port`

Port `1024–65535`. Changing it while the router is on: the old process stops, the new one starts,
`settings.json` is rewritten. **Restart Claude Code afterwards.**

### 5.10 `Logs`

The last lines of `router.log`. A line looks like:

```
<model> -> <provider>,<model> [ctx 128000 manual] | system=lean (stream) 200 in 1234ms | … | scale=1.562500 | tools_sent=18/24
```

`ctx` — the model's real window and its source (`manual` / `provider` / `capped by maxContext=…`),
`system=` — which system prompt was actually sent, `scale` — the token scaling factor,
`tools_sent` — how many tools reached the provider. The `TOKEN_CONTEXT` lines show the input
tokens as reported to Claude Code, the provider's real numbers, the window, the used %, and which
source the input number came from (`provider_usage` or the chars/4 estimate).

---

## 6. `≅ Models (/models)` — the model list

This is the content of `settings.json → modelPicker.options`. Claude Code shows it in `/model`.

### What a row holds

| Field | Meaning |
| --- | --- |
| `Model ID / alias` | the model's ID. **While the router is on** it is stored as `providerId,model` — that is how the router knows where to send the request |
| `Name in the list (label)` | the label the user sees in `/model` |
| `Context window (tokens, empty = auto)` | a manual window value (tokens). Empty = ask the provider |
| `Provider` | the router provider for this model; its name is also written into the row's `description` |

### Important rules

- **Router off** → the `Model ID` is written as-is, `Provider` is unavailable, no binding.
- **Router on** → the ID automatically becomes `providerId,model`. The name in the ID is the
  provider's `id` (e.g. `deepseek`, `openrouter`), not its display name.
- **`Hide built-in list`** (`replaceBuiltInOptions`) — on: `/model` shows only your rows; off:
  your rows are added to the built-in ones.
- **`! The config has availableModels`** — if `availableModels` is in the config, Claude Code may
  hide some rows. That is not a ccfg bug.
- **`⇩ Import from provider aliases`** — adds models from the current providers' aliases
  (`Primary`, `Sonnet`, `Opus`, `Fable`, `Haiku`) that are not in the list yet.
- **`⇄ Change position`** — moves a row: the cursor in the list is the position, `Enter` applies.
  Order in `/model` = order here (needs Claude Code ≥ 2.1.242).
- **`✖ Delete`** — removes the row.
- Row descriptions are synced automatically: `OpenRouter · 128k`, `DeepSeek · 64k`.
- The list is read **only** from user/managed settings, not from a project's
  `.claude/settings.local.json`.

### How a model is chosen at runtime

1. An explicit `providerId,model` binding — the request goes there, the model is known exactly.
2. A bare Claude name (`sonnet`, `opus`, `haiku`, `fable`, `claude-*`) — goes to the **provider
   of the last chosen model** (`router.active`), using that provider's model for the matching
   alias.
3. A bare **non-Claude** name (`deepseek-chat`) — goes to the provider that has this very model
   configured.

So: **choosing a model of another provider in `/model` moves every background call (like the
fast `haiku` for titles) to that provider as well.** That is intentional: the "active" provider
follows the chosen model.

---

## 7. `Claude Tools Hooker` (BETA)

Tools are what Claude Code announces to the provider. Here you can switch them off: **a disabled
tool is never sent**, and the model physically cannot call it (unlike "forbid it in the prompt").

- **`Enable all`** — remove every block.
- **`Lean preset`** — a typical set of "rarely needed" tools: `Workflow`, `ScheduleWakeup`,
  `CronCreate/Delete/List`, `EnterWorktree`, `ExitWorktree`, `ReportFindings`, `SendMessage`,
  `ListAgents`, `TaskOutput`, `NotebookEdit`, `AskUserQuestion`. Saves tokens but breaks some
  scenarios (planning, background tasks, asking the user). `ToolSearch` is **not** in the Lean
  preset — it lives in the bottom section.
- **`Ignore MCP (mcp_…, plugin_…)`** — throws out **all** MCP and plugin tools at once. Off by
  default. When on, such tools are not listed at all.
- **`Import from system-prompts.log`** — takes tool definitions from the system-prompt log.
  Useful when the catalog is still empty (you want to fill it before the first request). Needs
  `Log system prompts` on and at least one request through the router.
- **`Log system prompts`** — the switch that writes the **full** system prompt and every tool
  definition of each request into `system-prompts.log` (it lives on **this** screen, next to the
  import that reads it). The file can grow fast (rotates at 20 MB). It is what the import above
  consumes, and it is how you see exactly what goes upstream.

  > The system prompt may contain pieces of your context and file contents — the file is
  > sensitive, don't post it online.

The list is split into two sections:

- ordinary tools (top) — toggled one by one;
- **`⚠ Disabling is not recommended`** — tools the model cannot work without: `ToolSearch`
  (without it the model cannot load the schemas of deferred tools, so it cannot call any of
  them). These rows carry the `⚠` prefix in their own label, a disabled risky tool shows `off!`,
  and turning one off prints why in the notification. There is no separate header pinned above
  the list anymore — each risky row says it itself.

**The summary line at the top** shows: how many tools reach the model, the approximate per-request
token cost (`~12k of ~24k tok/request`), how many are hidden by MCP and how many are switched
off manually. Tool sizes appear after the first request through the router.

> Anthropic's server-side `web_search` tool (and `web_search_20250305`) is **excluded** from the
> list on purpose: it cannot be "given" or "denied" to the model — it is a server call the router
> intercepts itself (see §8).

Changes apply **to the next request**, no Claude Code restart needed.

---

## 8. WebSearch Hook

Claude Code can search the web, but it does it with a *nested* request to Anthropic servers using
the server-side `web_search` tool. A third-party provider cannot serve that request, so the
router **intercepts it itself** and answers through a plain HTTP search engine:

Tavily · Brave Search · Serper (Google) · Exa · SearXNG (self-hosted, needs `format=json`)

**Setup:** `Router → WebSearch Hook → Search providers → + Add search provider`.

| Field | Meaning |
| --- | --- |
| `Name` | your own name for the search provider |
| `Kind` | type: Tavily / Brave / Serper / Exa / SearXNG |
| `Base URL` | empty = the default URL for that kind |
| `API key` | needed for every kind except SearXNG |
| `Results per search` | empty = 8 |

- `Search provider (bound)` — the active provider; `←`/`→` switch it, `⟳ Test bound provider`
  checks connectivity.
- The answer comes in Anthropic's native format (`server_tool_use` + `web_search_tool_result`),
  so Claude Code shows it like an ordinary search result.
- The `WebSearch` tool **must stay enabled** in Claude Code. If you applied `Lean preset` and it
  turned `WebSearch` off — turn it back on in `Claude Tools Hooker`.

---

## 9. Scale usage and context window

### The problem

Claude Code hardcodes a **200 000** token context for any model ID it does not recognize, and
**1 000 000** for an ID with the `[1m]` suffix. Because of that:

- with a real 64k window the context bar shows 10 % instead of 100 %;
- auto-compact fires too late (or too early);
- the console prints "Model … isn't recognized · context assumed to be 200k tokens".

### The `Scale usage` mechanism

The router knows the model's real window (manual value → provider `/models` probe → cache) and
**scales** the token counts it reports to Claude Code:

```
scale = native_window / real_window        (native = 200k or 1M)
reported_tokens = real_tokens × scale
```

The provider still receives **real** tokens — scaling applies only to the numbers in the router's
answer. So the provider's billing stays honest while Claude Code's meter and auto-compact land on
the real limits.

Toggled with `Router → Scale usage to context`. Applies **immediately**, no restart.

### Removed: window declaration

Earlier builds wrote `CLAUDE_CODE_MAX_CONTEXT_TOKENS` (and with the `[1m]` suffix on a
below‑1M window: `CLAUDE_CODE_DISABLE_1M_CONTEXT`) into `settings.json → env`. That declaration
brought **nothing** the scaling above does not already do: it changed only which native window
Claude Code believed in (the scaling factor), while the meter and auto‑compact are driven by the
token counts the router reports — and those were already scaled against the real window. Its
value also went stale the moment the picked model or its probed window changed.

ccfg no longer writes these variables, and a leftover from an older build is cleared on ccfg's
launch, on every `settings.json` save, and when the router is turned off (a `.bak` copy kept).
**Restart Claude Code once after updating** so the cleared value takes effect and the stale
window stops overriding it. The startup line "Model … isn't recognized · context assumed to be
200k tokens" can appear again — it only states the assumption the scaling hides; the meter and
compaction still follow the model's real window.

---

## 10. Claude Desktop Router (BETA)

Claude Code Desktop (and Cowork) can work through a gateway with an Anthropic-compatible API.
The problem: the app accepts **only** model IDs of the form `claude-…`, and a third-party
provider's model cannot be named that way.

**ccfg's solution:** for every "provider + model" pair it issues one **fake ID**
`claude-<12 hex>`, the hash being SHA-256 of `providerId:model`. When a request arrives with such
an ID, the router resolves it back to the real provider and model.

- The hash is **stable**: the same pair always gives the same ID — write it once, reuse it.
- A fake ID does **not** move Claude Code's active provider: Desktop and CLI are two different
  clients.
- A fake ID that cannot be used (mode off, unknown, provider gone) answers a **clear error** —
  with the mode off too. A stale `claude-<hash>` entry left in Desktop's model list never
  silently rides the default model of another provider, and every refusal lands in `router.log`
  as a `REFUSED …` line (consecutive identical ones are logged once).
- Editing a row's provider/model re-hashes its ID; the **old IDs keep resolving** to the new
  pair (`ids` in `router.json`'s alias row), so Claude Desktop's saved model list does not break.
  silently sending the request to a default model.

### The `Router → Claude Desktop Router` screen

| Item | Action |
| --- | --- |
| `Enable` | on/off the mode (`Enter` / `←` / `→` toggle) |
| `claude-xxxxxxxxxxxx` | a fake-ID row; on the right — `provider · model`. `Enter`/`←`/`→` on a row = **delete** |
| `⎘ Copy model ID` | copies the model ID **under the cursor** to the clipboard |
| `⎘ Copy API Key` | copies the router token (`sk-router-…`) to the clipboard |
| `+ Add model` | pick a model from the providers' model lists — all providers are asked at once, each list lands when it arrives; a provider that does not answer `/models` stays listed and offers its custom-ID row instead of vanishing. `✎ Custom model ID…` = type one by hand |
| `⎘ Copy Gateway URL` | copies `http://127.0.0.1:<port>` — exactly what goes into Desktop's **Gateway base URL** field. `→` on this row edits the port here (the same editor as `Router → Port`, one restart path) |

The router token is only shown masked in the config, so for Desktop's "Gateway API key" field
there is a separate copy button.

> Deleting a row = `Enter` on it. That is not obvious, so the hint line at the bottom says it.

---

## 11. Connecting Claude Code Desktop manually

The full path: from installing the app to picking a model.

### Step 1. Install Claude Code Desktop

1. Open the official page: **https://code.claude.com/docs/en/desktop**
2. Pick your operating system and download the installer.
3. Run the installer normally and wait for the app to open.

### Step 2. Enable Developer Mode

1. In the app click the **three lines (☰) in the top-left corner**.
2. Menu: **Help → Troubleshooting → Enable Developer Mode…**
3. Confirm — the app **restarts**.
4. After the restart the same (☰) menu shows a **Developer** entry.

### Step 3. Open the gateway settings

1. ☰ → **Developer → Configure Third-Party Inference…**
2. The configuration window opens on the **Connections** tab.

### Step 4. Fill in the connection

| Field | Value |
| --- | --- |
| `Credential kind` | **Static Api Key** |
| `Gateway base URL` | `http://127.0.0.1:3456` — **without `/v1`** |
| `Gateway API key` | `sk-router-…` — the token from `router.json` |
| `Gateway auth scheme` | **bearer** |

**Where to get the URL and the token:** in `ccfg` → `⇄ Router` → **Claude Desktop Router** →
`⎘ Copy Gateway URL` and `⎘ Copy API Key`. The token lives in `~/.ccfg/router.json`
(`token` field) and is generated automatically on the router's first run.

> `3456` is the default port. Change it on this same screen (`→` on the URL row) or in
> `Router → Port` — the router restarts and Claude Code must be restarted after a port change.

> **Do not write `/v1` at the end of the base URL.** The app appends `/v1/messages` itself; a
> typed `/v1` makes the request land on `/v1/v1/messages`, and Desktop reports that as
> *"There's an issue with the selected model … It may not exist or you may not have access to
> it."* The router now also accepts the doubled path (logged once as a hint) instead of
> answering 404.

### Step 5. Add models

In the configuration window go to the **Models** tab and fill in each model:

| Field | Value |
| --- | --- |
| `Model ID` | the fake ID from `ccfg` → `Router → Claude Desktop Router` (a `claude-xxxxxxxxxxxx`), copied with `⎘ Copy model ID` |
| `Display Name` | a human name, e.g. `DeepSeek Chat` or `GLM-4.6` |
| `Max Effort` | depends on the model, usually **High** |

> **Model ID** is **not** the provider's real model ID. Write exactly the `claude-<hash>` ccfg
> issued: the router resolves only those. For the pair `deepseek` + `deepseek-chat` it looks
> like `claude-8c89812674b3`.

### Step 6. The rest of the settings

- **Default model effort** — the default reasoning level (`low` / `medium` / `high` / `max`),
  usually `medium` or `high`.
- Other options (e.g. "always start with the default model") — up to your taste.

### Step 7. Check

The setup works **the same for Code and for Cowork** — both modes go through the same gateway.
`ccfg` → `Router → Logs` should show lines like:

```
claude-8c89812674b3 -> deepseek,deepseek-chat [ctx 64000 manual] (stream) 200 in 1840ms | …
```

### Important

- **The router must be running.** `Router → Router` should show `● running`. With Windows
  autostart it comes up by itself; otherwise start it manually in the TUI.
- If `Claude Desktop Router` in ccfg is **off**, Desktop gets
  "Claude Desktop Router is off - turn it on in Router -> Claude Desktop Router".
- The Desktop app **has bugs**, especially in Cowork. For Code-level agent work (a repository,
  agent loops, MCP, hooks) use **Claude Code CLI** or the **Claude Code extension** for
  VS Code / JetBrains — they are fully supported. Desktop is convenient as an interface, but
  debug through the router logs.

---

## 12. `⚙ Settings (for claude)`

### Privacy

- **`Privacy: disable everything`** — one button enables the privacy flags, including telemetry,
  error reporting, non-essential traffic, attribution, GrowthBook, feedback surveys and feedback commands.
- **`Disable feedback commands`** — `DISABLE_FEEDBACK_COMMAND=1` disables `/feedback`, `/bug`, `/share`
  and drafted feedback.
- **`Disable auto-updater`** — `DISABLE_AUTOUPDATER=1`.

### `Time zone from IP`

Writes `env.TZ` = the IANA time zone of your current public IP (looked up on `ipapi.co`, fallback
`ipwho.is`); turning it off deletes the key. Claude Code prints its usage reset as
`Resets 9pm (<zone>)` using the system zone, so by default that line shows the region of the
machine, not of the IP the requests leave from. With `TZ` set, the two agree.

**Why it can be needed.** For users in Russia a zone that contradicts the IP (a VPN exit in one
country, a system clock in another) is one more visible mismatch, and in some cases keeping them
consistent is what people do to avoid trouble with their Claude account.

**What it does not do.**
- It is **not a guarantee of account safety** — it may help keep the account, nothing more.
  Anthropic still sees your IP, account and payment country; `TZ` changes none of them.
- It is cosmetic for the interface and for the date/time in the model's context; the reset
  moment itself is the same, only written in another zone.
- Whether any block or ban depends on the time zone at all is **not verified** — treat it as a
  precaution, not a bypass. Using Claude from a region it does not support may be against
  Anthropic's terms; that risk stays with you.
- It needs a Claude Code restart. If `/usage` still shows the old zone, set `TZ` at the OS level
  (see `GUIDE-timezone.md`).

### `Hide "Not logged in" notice`

Claude Code must see the key through **exactly one path**: either `apiKeyHelper` in
`settings.json` or `env.ANTHROPIC_AUTH_TOKEN` — never both (both is what Claude Code itself warns
about on start-up: `⚠ Both ANTHROPIC_AUTH_TOKEN and apiKeyHelper set · auth may not work as
expected`). This row decides which of the two paths ccfg uses, and it re-applies that choice on
**every** save the app makes, so a stale copy from an older build cannot survive:

- **On** — the key lives only in `apiKeyHelper: "echo <token>"` (this is what stops the "Not
  logged in" nag — Claude Code takes the key from the helper). `ANTHROPIC_AUTH_TOKEN` is removed
  from env in the same step, with the router on **and** without it. The router token is handed to
  the helper; a provider key typed in `⇉ Connection` is handed to it too, and the router keeps a
  copy of it in `router.json` while it runs (the `backupHelper` field).
- **Off** — ccfg deletes that helper (only its own `echo …` form — a helper of any other shape is
  the user's own command and is never touched) and puts the key back into
  `env.ANTHROPIC_AUTH_TOKEN`. When the router is off and the helper was the only place the key
  was kept, the token comes back from the helper itself; when the router was on, from the
  `backup`/`backupHelper` in `router.json`.
- `Show current config` lists `apiKeyHelper` (masked) and prints a `⚠` line when both paths are
  somehow set at once, so the state is visible before the next Claude Code launch explains it.

**Needs a Claude Code restart** — the file is read at launch. A damaged `settings.json` left by
an older build is repaired by `ccfg` on its own launch (single path re-applied, a `.bak` copy
kept) with a note printed to the terminal.

### `1M suffix in /model` (BETA)

Adds the `[1m]` suffix to every `/model` row bound to a router provider, so Claude Code treats
such a model as 1M-context.

- It changes the window shown in Claude Code's UI but does **not** increase the model's real
  window. The router notices the `[1m]` suffix (or the `context-1m` beta header) on the request
  and scales token counts against 1M accordingly — no extra `settings.json` variable needed.
- **Needs a Claude Code restart and re-picking the model in `/model`.**

### Deferred tool loading (ToolSearch)

`Settings → Tools → Deferred tool loading (ToolSearch)` writes `env.ENABLE_TOOL_SEARCH` as `"true"` when
ToolSearch is available and `"false"` when it is excluded. The value is synchronized with both tool
lists: `router.disabledTools` and `permissions.deny`. If either list excludes `ToolSearch`, the value is
`"false"`; otherwise it is `"true"`.

`ENABLE_TOOL_SEARCH=false` makes Claude Code load tool definitions upfront instead of using deferred
tool search. It does not override models or organizational policies where tool search is unsupported.
A Claude Code restart may be needed for features that read environment variables only at startup.

### `Disable auto mode`

`permissions.disableAutoMode = "disable"` — Claude Code cannot switch into `auto` (the fully
automatic mode). A top-level `settings.json` property, not env.

### `Default permission mode`

`permissions.defaultMode`. Values (cycle with `←`/`→`):

| UI value | In settings.json | Meaning |
| --- | --- | --- |
| manual | `default` | every action asks (Claude Code's normal behaviour) |
| accept edits | `acceptEdits` | file changes accepted automatically |
| plan | `plan` | planning only, no edits |
| auto | `auto` | fully automatic mode |
| bypass permissions | `bypassPermissions` | all checks skipped |

Claude Code stores `manual` under the name `default` — ccfg does the same.

### `Max context, all models`

A hard ceiling on the context window for **every** model (tokens, minimum 1024). Overrides both
manual values and what a provider reported — `Scale usage` then scales against the capped window.
Empty = no cap. The cap lives only in `router.json` (hot reload), so it **applies to the next
request**, no Claude Code restart.

### Numeric settings

| Field | Variable | Meaning |
| --- | --- | --- |
| `Max output tokens` | `CLAUDE_CODE_MAX_OUTPUT_TOKENS` | the reply cap |
| `Max thinking tokens` | `MAX_THINKING_TOKENS` | the reasoning budget |
| `API timeout (ms)` | `API_TIMEOUT_MS` | the request timeout |

> `MAX_THINKING_TOKENS` acts on the Claude Code side. **The router does not translate the
> reasoning budget into OpenAI format** — see "Limitations" below.

---

## 13. `✚ Extra (plugins)`

The Extra screen manages ccfg's **optional Claude Code plugins**. They ship in the `plugins/`
folder of the app — that folder *is* ccfg's own marketplace (`plugins/.claude-plugin/
marketplace.json`), packed into the npm package next to `bin/`.

### The screen

| Key | Action |
| --- | --- |
| `Enter` / `→` | install (a not-installed plugin) · on/off (an installed one) |
| `d` | delete an installed plugin |
| `←` / `Esc` | back |

Each row shows a checkbox (is it **on**), the version, and how it got there: `not installed`,
`installed · on`, `installed · off`, `installed · from an older ccfg folder` (the registry points
at a plugin folder of a previous npm install — turning such a plugin on re-pins it to this
ccfg's files), `files missing from this ccfg`. The description of the plugin under the cursor
shows under the list. The main menu shows the row as `✚ Extra (plugins)` with an `N/M on` badge.

**How ccfg drives it:** every change shells out to Claude Code's own `claude plugin` CLI
(`install` / `enable` / `disable` / `uninstall` / `marketplace add|remove`, `--json`). ccfg
**never writes `enabledPlugins` / `extraKnownMarketplaces` by hand** — those keys stay Claude
Code's, so its registry never drifts. Installing adds the marketplace; deleting the **last**
plugin removes the marketplace with it, so nothing is left behind. The marketplace source is
resolved from the binary's own location (compiled) or this file's (source) — never the cwd,
so a npm update that deletes the old folder cannot leave dead paths behind.

> **Plugin hooks load at the next Claude Code start** — install/toggle/delete all need a restart.
> Diagnostic if something looks wrong: `ccfg --plugins-probe` prints (as JSON) which plugins
> folder this build resolves and what the registry answers. Requires `claude` on PATH
> (v2.1.318+ plugin CLI); without it the screen says so and offers nothing.

### Where the plugins work

**Claude Code CLI (terminal) is the surface these plugins are built and tested for** — both work
there fully. **Claude Code Desktop** is supported too (its own test files: `desktop.test.tsx` in
each plugin folder): the hooks run identically there, and the two places the drawing differs are
covered — Desktop draws no `tail` on the hint line, so `statusline` puts its numbers on the
footer's mode labels there (the `SessionMode` line at the right of the prompt footer); Desktop
*does* draw a transcript row from `$.ui.place`, so `auto-continue`'s verdict stays a row there and
never becomes a toast.

In the **Claude Code extension** (VS Code / JetBrains) Extra plugins are **BETA**, and only
**auto-continue** is supported there: its check is a Stop hook, which fires the same way on the
extension's surface (tested in `plugins/auto-continue/auto-continue.test.tsx`, a `vscode`
session — the check blocks and releases exactly as on the terminal). The verdict row has no
canvas there, so it lands as the notification-bar line (the toast's scrollback form).

`statusline` is the plugin that does **not** carry over to the extension: the extension draws
neither the hint line's `tail` nor the footer mode labels, so there is nothing for it to draw on —
installing it there is harmless and simply shows nothing.

So: **terminal — both; Desktop — both; extension — auto-continue only, statusline shows
nothing.** Extra itself (install / on-off / delete) works from any machine — it drives Claude
Code's own plugin registry, which every surface reads.

### Plugin: statusline

(renamed from `context-counter`: ccfg moves an existing install over on the next start.) The line
at the end of the hint line under the prompt input:
**`(12.5k/128k · 5h 23%) | Sonnet 5.5`**

- **Context** — the live context fill, `(used/total)`, in real token units (details below).
- **Usage** — only with an **Anthropic subscription** (Pro/Max/Team/Enterprise): the share of the
  rate-limit window used, `5h` and/or `7d`, inside the same brackets after a `·` divider. It comes
  from the rate-limit windows Claude Code reports; with no subscription (API key, custom endpoint,
  router on) there are none, and ccfg does not even list the setting.
- **Model title** — after the brackets, behind a `|`: through the router, the model name the router
  resolves the pick to (no provider prefix); otherwise the Claude id made readable
  (`claude-sonnet-5-5` → `Sonnet 5.5`, `claude-opus-4-1-20250805[1m]` → `Opus 4.1 (1M)`). Claude Code
  exposes no display name to plugins, so the Claude title is derived from the id; an id it cannot
  read is shown as it is.
- **Effort** — the reasoning effort of the session's last main-thread step, after the model title
  (`(12.3k/200k) | Sonnet 5.5 · ◐ Medium`): `◈ Max`, `◉ xHigh`, `● High`, `◐ Medium`, `○ Low`. It comes
  from the `turn.step` event, so it appears with the first step and follows a `/effort` change from the
  next step on; a model that takes no effort (or a numeric budget) shows nothing.
- **Hide key hints** — cuts the engine's own key hints off the hint line: `esc to interrupt`,
  `ctrl+c to copy`, `shift+click to native select`, `? for shortcuts`, `← for agents`, and a
  parenthesised `(shift+tab to cycle)` (the permission mode itself stays). Off by default. It works by
  rewriting the line, so while the line carries a pill (`1 shell`, `2 agents`) it is left untouched and
  the hints stay visible - a rewrite would make the pill unclickable. A hint that does not
  read as «key + to/for + text» is left alone. Terminal only.
- **Settings** — ccfg: *Extra → statusline → `s`* (each part on/off, the usage window: 5-hour /
  7-day / both, effort, hide key hints). Saved to `~/.ccfg/statusline.json` (all on, hints shown, by
  default). The plugin polls the files it depends on (`statusline.json`, `router.json`,
  `router.active`, the `/model` labels in `settings.json`) every 500 ms by mtime and redraws on a
  change, so a toggle applies within half a second, **without restarting Claude Code** and without a
  keystroke; a draw itself reads no files. On Desktop each
  figure is its own footer label (`context …`, `usage …`, the model title, the effort). The text is dim like the
  rest of the hint line: a plugin's `tail` carries no colour.

The context figure in detail:

- It reads **`GET /v1/context`** from the router (§9): the provider/model the last real
  `/v1/messages` resolved to, the model's **real capped window** (never the 200k/1M Claude Code
  assumes), and the fill — the router's calibrated in-flight estimate while a request streams,
  then the provider's actual input/output numbers once it ended. The estimate is calibrated by
  the learned per-model chars→tokens factor (`tok-factors.json`), so the counter lands where the
  provider's real figures will.
- **The router must be running** (and the model routed through it). The counter resolves the
  current model the same way the router does — `provider,model` binding, desktop fake IDs,
  bare Claude aliases → the active provider — so it follows your `/model` picks.
- Without a router answer it falls back to its own `chars/4` estimate of the conversation plus
  the window from `router.json` (manual values → probed, mirroring the router). Estimates ride the
  **learned chars→tokens factor** of the model (the same factor the router's own estimates ride,
  taught by every completed request), and **API figures the router scaled are divided back by its
  k** — the two units never mix: the engine's local breakdown is an estimate (it rides the factor),
  the router-scaled usage numbers are the scaled ones (they ride k). Mid-stream refresh ticks are
  gated at 1k tokens, so the number moves at a readable pace.
- **While a generation streams** (the prefill line): the fill is the last snap's base plus the
  streamed text/tool arguments estimated through the factor — a live estimate, not a provider
  figure, so it lands near, not exactly, the server's number; the step's stop chunk (and a
  `/v1/context` record, when one matches) snaps it exact. The same estimate covers the gap after a
  tool result enters the next request's context.

### Plugin: auto-continue

A **Stop hook** that keeps the agent working until it declares the task finished.

- At the end of every generation the plugin checks the agent's last answer. **`-IM_END-` as the
  very last token** (a code fence, quotes, or punctuation around it don't hide it) = the task is
  done, the stop stands. Without it, the plugin sends the agent back to finish — the check
  re-runs at the end of each next generation.
- The re-prompt the plugin sends is **English on every surface** — one contract text for local and
  cloud models alike, the way Claude Code's own tools and system prompt always read English.
- **Every check draws its own chat row** — a ring of 3 slots: the checks of the current prompt stay
  visible and the history never piles up (the fourth check rewrites the oldest slot). The row appears reading
  `→ auto-continue validation (checking)` and flips to the verdict: `(done)` when the last answer
  really ended with `-IM_END-`, `(continue)` when it did not and the agent was sent back to
  finish; `(background)`, `(scheduled)` and `(cap)` for the pass-throughs. A blank row sits above each
  verdict. The rows are display-only, **the prompt's own**: your next prompt clears them (the slots
  draw empty) and the ring rewinds, so the check rows do not stack through the conversation.
  **In the extension the chat row has no canvas** — the check
  answers there as the notification-bar line (`→ auto-continue validation (done)`), the toast's
  scrollback form.
- **Compact notice while a check runs** — the status line under the prompt pins
  `auto-continue: checking…` and clears at the verdict, on every surface (the terminal and the
  extension alike); it needs no canvas, so it is the notice form that never fails to show.
- **The continuation streams no thought text to the chat** — the step that answers the check prompt
  streams its `thinking` pieces; auto-continue drops them from the stream, so what the person sees
  live of the thought is its `Thought for Ns` row showing duration only (the engine's own bracket
  items for the block ride on, and the row opens from them), while the stored block keeps the text
  whole — ctrl+o shows it, as with `-IM_END-`.
- **`-IM_END-` never shows in the chat**: the plugin strips the marker from the drawn reply the
  way a thinking block is hidden. The stored message keeps it (ctrl+o shows the text as it was),
  so the contract with the plugin survives while the marker stays invisible to the person.
- `/autocontinue` controls the check: bare = toggle, also `on` / `off` / `toggle` / `help`.
- The state lives in **`~/.ccfg/autocontinue.json`** (the plugin's own file, not
  router.json) — so it survives plugin reinstalls and reinstalls of ccfg. A fresh install is
  **on**.
- Protections: one runaway prompt gets at most **30 continuations**, then the agent's natural
  stop stands. The cap counts the **person's** prompts only: the plugin's own re-prompt, background
  task **notifications** and other injected meta prompts are not new work and never renew it — a
  new prompt from the composer (or the SDK) does. A stop parked on in-flight **background work** is
  passed through — continuing over it would kill the wake-up. A stop parked on **scheduled wakes**
  (`/loop`, cron, a wakeup scheduled for later) is passed through too: the wake ends the session, a
  generation spent now is not what was scheduled. Subagent ends are left alone (the check runs on
  the main loop only).
- Turning the check off (`/autocontinue off`) leaves the installed plugin in place; the row stays
  `installed · on` in Extra (the plugin is enabled; its own state says off). Delete it with `d`.

**When it helps, when it hurts.** The check pays off on **small local models** (Qwen-class:
`qwen3.8-flash-next`, `qwen3.8`, comparably sized local/quantized models): they often *announce*
the next step and end the turn on it — a reply that stops at "Проект изучен, приступаю к правкам:"
("the project is studied, starting the edits:") with no edits following. auto-continue catches
exactly that: no `-IM_END-` in the answer → the agent is sent back, and it actually does the
work it promised.

On models **without** this habit — cloud providers, larger local models that finish what they
start — turn the check **off** (`/autocontinue off`): every finished answer there gets one extra
re-prompt and a whole extra generation spent to say `-IM_END-`, so the plugin costs additional
tokens per task for zero gain. Rule of thumb: on = the model ends its turns mid-plan; off = the
model finishes on its own and the check only bills you for the declaration.

---

## 14. What needs a Claude Code restart

| Action | Restart needed? |
| --- | --- |
| Router on/off | **Yes** |
| Changing the port | **Yes** |
| The `[1m]` suffix | **Yes** (+ re-pick the model in `/model`) |
| `Hide "Not logged in" notice` | **Yes** |
| Changing the provider in `⇉ Connection` | **Yes** |
| Plugin install / on-off / delete in `✚ Extra` | **Yes** — a plugin's hooks load at the next Claude Code start |
| The `/model` list | No — picked up on the next Claude Code launch |
| `Max context`, `Scale usage`, `WebSearch Hook`, `Claude Tools Hooker`, `System Prompt Replacer` | **No** — applies to the next request |
| Provider/model edits in the router | **No** — the router re-reads `router.json` on mtime change (hot reload) |

---

## 15. Diagnostics

### Fast router check

```bash
curl http://127.0.0.1:3456/health
# {"ok":true,"app":"claude-config-router","port":3456,"pid":12345}
```

### Common problems

| Symptom | Cause and fix |
| --- | --- |
| `✗ Write error` on save | `settings.json` is damaged or not writable. A `.bak` sits next to it — restore by hand |
| `⚠ Both ANTHROPIC_AUTH_TOKEN and apiKeyHelper set · auth may not work as expected` at Claude Code start-up | `settings.json` carries the key through both paths (an older ccfg build could leave it that way). ccfg fixes this by itself: its launch re-applies the single key path (a `.bak` copy kept, a note printed), and every ccfg save keeps the invariant (§12). Flip `⚙ Settings → Hide "Not logged in" notice` if you want to pick the path yourself, then restart Claude Code |
| `is not valid JSON - using router.json.bak instead` in `router.log` | `router.json` was hand-edited into invalid JSON or a write was interrupted (an antivirus lock on Windows). ccfg falls back to the backup copy, so providers survive; fix or delete `router.json` — the next TUI save rebuilds it from the backup + defaults |
| Claude Code does not see your models | not restarted after edits, or `availableModels` is hiding the rows |
| `Router has no providers` | add one: `Router → Providers → + Add provider` |
| `401 Invalid router token` | `settings.json` and `router.json` diverged. Turn the router off and on again — every ccfg save now rewrites the router token onto its single key path (env or the helper, see §12) |
| `[Provider] 404 not found` | the provider does not know this model — check the model ID in `Router → Providers` |
| `Model … isn't recognized · context assumed to be 200k tokens` | the model is not recognized by Claude Code. Set the window manually in `≅ Models` (`Context window`) |
| Model silent / hangs | look at `Router → Logs`: the line shows the upstream status and, on an error, the provider's reply text |
| `Router did not start` / `cannot listen on :3456 … EADDRINUSE` in `router.log` | another router process already holds the port — usually the npm-installed `ccfg` router, an old process, or autostart. Stop it there (or change the port), then turn the router on again |
| Running from source with `npm run dev`, router never starts (crashes on start) | builds up to 0.3.34 re-spawned the router **without** the `--import tsx` flag (`ERR_UNKNOWN_FILE_EXTENSION ".tsx"`); fixed in 0.5.0 — the spawned router now inherits the TUI's loader flags. The wait for it to come up is 12 s (also since 0.5.0), so a slow cold start is no longer reported as a failure |
| Claude Code plugins disappeared | `Ignore MCP` is on — turn it off in `Claude Tools Hooker` |
| `✚ Extra` says `no claude CLI` | `claude` is not on PATH (the plugin CLI needs v2.1.318+). Install/launch Claude Code once, then reopen Extra |
| A plugin row reads `installed · from an older ccfg folder` | a npm update deleted the folder the registry points at. `Enter` on the row re-pins it to this ccfg's files, then restart Claude Code; `ccfg --plugins-probe` shows what the registry answers |
| A plugin's hooks do nothing | Claude Code was not restarted — a plugin's hooks load at the next start only (see §14) |
| statusline shows nothing | the router is off, or the model does not go through it — the counter reads the router's `GET /v1/context` (§13). In mixed mode a Claude model has no router record: the counter then shows Claude Code's own figures. If nothing is drawn at all, start Claude Code with `--plugin-dir` — it reports a hooks module that failed to load |
| `Model … isn't recognized · context assumed to be 200k tokens` stays | it is Claude Code's own start-up warning for a name it does not know. A `[1m]` suffix on the model (`⚙ Settings → 1M suffix in /model`) removes it; the router still scales usage to the real window |
| Model behaves strangely / not like Claude | check what actually goes upstream (§15, last part): a `System Prompt` replacement or a provider-specific prompt can change behaviour; `ToolSearch` disabled is also a common cause — see §7 |
| Claude Code Desktop cannot connect | check: the router is running, `Claude Desktop Router` is on, Desktop has `http://127.0.0.1:3456` (**no `/v1` at the end**) and the right `sk-router-…`, and its Model List holds the **fake** IDs. The exact failure Desktop shows for a wrong URL/key/ID is "There's an issue with the selected model …" — every such refusal now appears in `router.log` as a `REFUSED …` line, and a `/v1/v1/...` request is served (with one hint line in the log) |
| Windows: the router did not come up after a reboot | check `Router → Autostart` (it should be on) and that `autostart.vbs` was not deleted |

### Where to see what really goes to the provider

Turn on `Router → Claude Tools Hooker → Log system prompts` and open `~/.ccfg/logs/system-prompts.log` — there you
see the system prompt, the tool list and all request parameters. This is the fastest way to
understand why a model behaves differently than expected.

---

## 16. Limitations and known bugs

- **Claude Code Desktop — BETA.** The app itself has bugs (especially Cowork). For agent-level
  Code work use Claude Code CLI or the VS Code / JetBrains extension.
- **Thinking budget goes only where you name the parameter; effort only through the ladder.** The router
  never forwards Anthropic's `thinking` object. The budget is sent as the provider's own field only when
  you set one per model in `Router → Reasoning Effort`; `effort` goes upstream only via that model's
  ladder, and only when Claude Code sends an effort for that model.
  `Max Effort` in Desktop currently only affects its own interface.
- **The reasoning budget (`MAX_THINKING_TOKENS`)** acts on the Claude Code side, but
  `thinking.budget_tokens` itself is not carried into the OpenAI request.
- **`top_k`** is not part of the OpenAI spec: providers that know it use it, the others ignore
  (or, on strict gateways, may reject the request).
- **Third-party models with Claude Code's instructions** — Claude Code expects Claude; on
  GPT/DeepSeek/GLM behaviour can differ (tool format, answer length). Replacing the system
  prompt (§5.4) amplifies this: the replaced prompt must fit the provider you route to.
- **Autostart is Windows-only** for now. On Linux/macOS the item is inactive (planned).
- **Claude Code version.** Tested on v2.1.242 – v2.1.335+ (tested on v2.1.335). Newer versions may change the
  `modelPicker` format or the tool list.

---

## 17. Architecture (for people editing the code)

```
src/
├─ core.tsx                 entry: --router → proxy only, otherwise the TUI
├─ config.ts                CONFIG_PATH, APP_VERSION, CHANGELOG, withEnv/withPermissions,
│                           withLoginHelper, LEAN/DEFAULT prompts, atomic settings.json save
├─ cli/
│  ├─ app.tsx               screen router, commit()/setRouter() — the only write paths
│  ├─ data/                 providers · picker · router · settings · sp · plugins — logic without UI
│  ├─ screens/              main · router · providers · form · picker · settings · tools ·
│  │                         desktop · sp (System Prompt Replacer + nano editor) · extra (plugins) ·
│  │                         modelfetch · changelog · view
│  └─ ui/                   menu · form · terminal · badge · clipboard · util · focus
└─ router/
   ├─ server/               run.ts (Bun.serve | node:http) · handler.ts · node.ts
   ├─ convert/              request.ts · response.ts · stream.ts (AnthropicEmitter)
   ├─ network/              models.ts (addressing) · context.ts (window & scaling) · desktop.ts
   ├─ tools/                parse · catalog · filter · known · types
   ├─ system/               paths · config · logging · process · types · util
   ├─ systemprompt.ts       system-prompt replacement + recording the live Claude Code prompt
   └─ websearch.ts          intercepting the nested web_search call

plugins/                    ccfg's own marketplace (shipped in the npm package, next to bin/)
├─ .claude-plugin/marketplace.json
├─ statusline/              hooks/register.tsx — (context · usage) | model · effort on the hint line (GET /v1/context, statusline.json)
└─ auto-continue/           hooks/register.tsx — the -IM_END- Stop check + /autocontinue
```

The Lean prompt and the editor's starting text are kept in `src/config.ts` — that is what the
compiled binary uses. Running from source additionally reads the author's copies from the project
root when they are there. Keep the embedded text and those copies in sync.

Principles worth keeping:

- **One write path.** `commit()` (for `settings.json`) and `setRouter()` (for `router.json`) —
  every change goes through them; both save atomically and keep a `.bak`. Plugins are the one
  exception: `data/plugins.ts` changes Claude Code's registry **only** through `claude plugin
  ... --json`, never by writing the registry keys itself.
- **The router re-reads `router.json` on mtime change** — so TUI edits apply to the very next
  request without restarting the process.
- **Code must run under both Bun and plain Node** (`server/node.ts` is the `node:http` bridge).
  The compiled binary must work from its internal virtual FS (`selfCommand()` in
  `system/process.ts` detects the `~BUN` / `$bunfs` paths). `selfCommand()` also carries the
  parent's loader flags (`--import tsx` → absolute file URL) into the re-spawned router, or the
  child dies with `ERR_UNKNOWN_FILE_EXTENSION`.
- **Every source file starts with the author's attribution block** — keep it.
- There is no test suite: verify changes by running the TUI or exercising the router
  (`--router` + its `/health`).

---

## 18. Data and privacy

- `router.json` holds the provider **API keys**, the router token, and `lastSeenSystemPrompt`
  (the last system prompt Claude Code really sent) — the file is written `0600`. Don't commit it.
- `system-prompts.log` can contain the system prompt, fragments of your context and file
  contents. It is started **manually** (`Claude Tools Hooker → Log system prompts`) and is for debugging.
- The router listens on **127.0.0.1 only** — unreachable from the network. It is a local tool.
- In `⇉ Connection`, OpenRouter's key is stored in `ANTHROPIC_API_KEY` as an **empty string** so
  the official Anthropic key does not leak to a third-party provider by accident.

---

*This document matches `ccfg` 0.5.2. When the program updates, check `≡ Changelog` in the TUI and
`claude.req.version` — the supported Claude Code versions are recorded there.*
