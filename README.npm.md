<div align="center">

# Claude Code Configurator (`ccfg`)

<img src="https://raw.githubusercontent.com/anissimov12/Claude-Code-Configurator/master/assets/credits.gif" alt="ccfg credits screen" />

[![Language](https://img.shields.io/badge/Language-TypeScript%205.x-white?style=flat-square&labelColor=black&color=white&logo=typescript&logoColor=white)]()
[![Built with](https://img.shields.io/badge/Built%20with-Ink%20%2B%20React-white?style=flat-square&labelColor=black&color=white)]()
[![Proxy](https://img.shields.io/badge/Proxy-Local%20only%20(127.0.0.1)-white?style=flat-square&labelColor=black&color=white)]()
[![License](https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-white?style=flat-square&labelColor=black&color=white)](https://github.com/anissimov12/Claude-Code-Configurator/blob/master/LICENSE.txt)

<p align="center">
  <a href="https://github.com/anissimov12/Claude-Code-Configurator">GitHub</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/anissimov12/Claude-Code-Configurator/blob/master/DOCS.md">DOCS</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/anissimov12/Claude-Code-Configurator/blob/master/LICENSE.txt">LICENSE</a>
</p>

**Claude Code Configurator** - a small terminal app: Claude Code `settings.json` (custom `/models` list, disable all telemetry, error reporting, auto-updater, etc), context scale factor, router, claude tools hooking, claude tools disable, hooking default tool WebSearch on custom provider, etc...

## Features

**Provider selection** - switch between the official Anthropic API and presets for OpenRouter, DeepSeek, Moonshot (Kimi), Z.AI (GLM), and MiniMax, or point at any custom endpoint that speaks the Anthropic Messages API.

**Local router** - a tiny proxy on `127.0.0.1:3456` that accepts Anthropic Messages requests and translates them to OpenAI-compatible `chat/completions`, complete with streaming, tool calls, and images. You pick a model as `provider,model`, and the router takes care of sending it to the right place.

**Scale usage** - tells Claude Code how big the context window really is, so the usage bar actually makes sense. You can also set a hard cap (*Max context*) and use the (Beta) `[1m]` suffix for `/model` entries. (The old `CLAUDE_CODE_MAX_CONTEXT_TOKENS` declaration is gone - the router scales the numbers itself, against the model's real window.)

**Extra (plugins)** - the *Extra* screen manages ccfg's optional Claude Code plugins, shipped in the `plugins/` folder (the app's own marketplace): install, on/off, uninstall from the TUI - installing adds the marketplace, deleting the last plugin removes it, so nothing is left behind. ccfg drives it through Claude Code's own `claude plugin` CLI (it never writes `enabledPlugins`/`extraKnownMarketplaces` by hand), and a plugin's hooks load at the next Claude Code start. Two ship with ccfg:

- **statusline** (was context-counter) - `(used/total · usage) | model` at the end of the hint line: the live context, the Anthropic subscription's usage (only with one; its window is chosen in ccfg) and the model's title. An option hides the engine's key hints (`esc to interrupt`, `ctrl+c to copy`, `← for agents`, …) from the line, and settings changed in ccfg apply within half a second. The context numbers come from the router's `GET /v1/context`: the provider/model it resolved, the model's *real* capped window (never the 200k/1M Claude Code assumes), and the fill - the router's estimate while a request streams, the provider's actual tokens once it ended (calibrated by a learned per-model chars→tokens factor, so it lands where the provider's real figures will).
- **auto-continue** - at the end of every generation the plugin checks the agent's last answer: ending with `-IM_END-` (nothing after it) means the task is done and the agent stops; an answer without it is sent back to finish, and the check repeats at each next generation end. `/autocontinue` (`on`/`off`/`toggle`) switches it, the state survives reinstalls, a runaway prompt gets at most 30 continuations, and a stop parked on background work is passed through.

Extra plugins are built for the **Claude Code CLI (terminal)**, where both work fully, and they carry over to **Claude Code Desktop** (the counter moves to the footer's mode labels there, and auto-continue's verdict stays a transcript row). In the **Claude Code extension** (VS Code, JetBrains) they are (BETA) and only **auto-continue** is supported - its Stop hook fires the same way there; `statusline` has nothing to draw on (neither the terminal's hint line nor the footer labels exist in the extension) and shows nothing.

**Claude Desktop Router (BETA)** - Claude Code Desktop only accepts `claude-...` model names, so ccfg hands out one fake model ID per provider model (the hash of the pair, so it stays the same) and the router resolves it back to the real provider and model.

**System Prompt hook** - with it on, the router replaces the huge system prompt Claude Code sends (~25-30k tokens) with one of yours: the shortened Lean version built into ccfg, or your own text edited in a built-in nano-style editor (`Router -> System Prompt`). The provider is paid for the smaller prompt and Claude Code's context meter counts it too. "Edit System Prompt" opens with the built-in starting prompt and can start from the live prompt the router recorded.

**WebSearch hook** - when Claude Code wants to search the web, the router answers that request through your favorite search provider (Tavily, Brave, Serper, Exa, or SearXNG), in the original Anthropic format.

**Tools Disable** - hide specific Claude Code tools from the model entirely. It just never sees them, so it won't try to call them. The app keeps a catalog of every tool Claude Code has ever announced.

**`/model` management** - edit your model list (`modelPicker.options`), import aliases straight from your settings or the router, and add models by *fetching* them: `+ Add model` opens the provider's `/models` list with a search line and a provider switcher; picking a model reads its context window and opens the editor prefilled (model ID, label, Context).

**Router autostart** - the router can start with the system, no admin/root rights needed: on Windows via Registry `Run` + a hidden launcher, on Linux via an XDG autostart entry (`~/.config/autostart/claude-config-router.desktop`, works in GNOME, KDE, XFCE, etc.). Toggle it and check whether it's running, right from the TUI.

**Permission modes** - pick Claude Code's `permissions.defaultMode` (manual, accept edits, plan, auto, bypass permissions) and turn its auto mode off (`disableAutoMode`), right from Settings.

**Environment settings** - switch Claude Code's privacy flags (`DISABLE_TELEMETRY`, error reporting, nonessential traffic, auto-updater) and numeric limits (`CLAUDE_CODE_MAX_OUTPUT_TOKENS`, `MAX_THINKING_TOKENS`, `API_TIMEOUT_MS`) in `settings.json`, and write the `ANTHROPIC_*` keys through the provider form. Every save keeps a `.bak` copy, so a bad change is easy to undo.

---

</div>

## Supported Environments

<table>
  <thead>
    <tr><th>Product</th><th>Support</th></tr>
  </thead>
  <tbody>
    <tr><td><b>Claude Code CLI</b> (terminal)</td><td>✅ Ya</td></tr>
    <tr><td><b>Claude Code Extension</b> (VS Code, JetBrains)</td><td>✅ Ya</td></tr>
    <tr><td><b>Claude Code Desktop</b></td><td>🟨 (BETA)</td></tr>
  </tbody>
</table>

---

## Install

### One-line installer (compiled binary, no Node/Bun needed)

Downloads the binary for your OS/CPU and the plugins from the **latest GitHub release**, checks the SHA-256 and puts them in `~/.ccfg` (`%USERPROFILE%\.ccfg` on Windows), adding `bin` to your PATH. Re-run it to update.

### Linux & MacOS
```bash
curl -fsSL https://raw.githubusercontent.com/anissimov12/Claude-Code-Configurator/master/scripts/install.sh | sh
```

### Windows 10/11
```powershell
irm https://raw.githubusercontent.com/anissimov12/Claude-Code-Configurator/master/scripts/install.ps1 | iex
```

Builds: Linux x64 / arm64 (glibc and musl), macOS x64 / arm64, Windows x64 / arm64, plus `-baseline` x64 builds for CPUs without AVX2 (picked automatically where the CPU can be asked). Options are environment variables: `CCFG_VERSION` (a release instead of the latest), `CCFG_HOME` (install folder), `CCFG_BASELINE=1`, `CCFG_NO_MODIFY_PATH=1`, `CCFG_KEEP_NPM=1`, `CCFG_BASE_URL` (a mirror). On Windows the installer also removes an existing npm install of ccfg (`npm uninstall -g @myryafka/claude-config`, its shims, and a router still running from it) so the old command cannot shadow the new one; `CCFG_KEEP_NPM=1` skips that. To uninstall, delete the install folder and the PATH line.

Releases are built by `.github/workflows/release.yml` when a `vX.Y.Z` tag is pushed (the tag must equal `version` in `package.json` and `APP_VERSION` in `src/config.ts`).

### Node Package Manager

```bash
npm install -g @myryafka/claude-config
```

---

## Usage

### TUI

```bash
ccfg
ccfg --file <path to settings.json>   # work with a different claude settings file
```

### Router

```bash
ccfg --router           # start the local proxy, no TUI
```

The router binds to `127.0.0.1` only - it never listens on the network. Default port is `3456`. Once it's enabled, `ANTHROPIC_BASE_URL` in `settings.json` points at it automatically, and the auth token becomes the one stored in the router config.

### Developer

```bash
npm start               # start with bun
npm run build           # for bin\ccfg build
npm run dev             # start with node.js
```

---

## Files

| File | What it is |
| --- | --- |
| `~/.claude/settings.json` | Claude Code settings - the app edits it and keeps a `.bak` copy |
| `~/.claude-config/router.json` | Router config (port, token, providers, hooks, system prompt), written with `0600` permissions |
| `~/.claude-config/router.log` | What the router has been doing |
| `~/.claude-config/system-prompts.log` | Full system prompts of every request (only when enabled) |
| `~/.claude-config/tools-catalog.json` | Catalog of the tools Claude Code has announced |
| `~/.claude-config/router.pid` | PID of the running router |

---

## [Compatibility](https://github.com/anissimov12/Claude-Code-Configurator/blob/master/claude.req.version)

Tested against Claude Code **v2.1.242 - v2.1.335+** (tested on v2.1.335)

---

## Support the project

ccfg is free and developed in spare time. If it saves you time, you can support the author:

| Coin | Address |
| --- | --- |
| ETH | `0x5a3C1f348A5b03D1230DdD3099b6F26520dCdF97` |
| BTC | `bc1qsgsu9sszk46gxj7xek7eujcluahkfu3ryn8jl6` |
| TRON | `THX1seqksC8h3He3PE2c2BadZ9XkumFatx` |

Double-check an address before sending - crypto transfers cannot be reversed.

---

## License

Distributed under the **PolyForm Noncommercial 1.0.0** license - see [LICENSE](https://github.com/anissimov12/Claude-Code-Configurator/blob/master/LICENSE.txt). Please keep it that way: non-commercial use only.
