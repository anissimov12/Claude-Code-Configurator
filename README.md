<div align="center">

# Claude Code Configurator (`ccfg`)

**Claude Code Configurator** - a small terminal app: Claude Code `settings.json` (custom `/models` list, disable all telemetry, error reporting, auto-updater, etc), context scale factor, router, claude tools hooking, claude tools disable, hooking default tool WebSearch on custom provider, etc...

[![Language](https://img.shields.io/badge/Language-TypeScript%205.x-white?style=flat-square&labelColor=black&color=white&logo=typescript&logoColor=white)]()
[![Built with](https://img.shields.io/badge/Built%20with-Ink%20%2B%20React-white?style=flat-square&labelColor=black&color=white)]()
[![Proxy](https://img.shields.io/badge/Proxy-Local%20only%20(127.0.0.1)-white?style=flat-square&labelColor=black&color=white)]()
[![License](https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-white?style=flat-square&labelColor=black&color=white)](LICENSE.txt)

## Features

**Provider selection** - switch between the official Anthropic API and presets for OpenRouter, DeepSeek, Moonshot (Kimi), Z.AI (GLM), and MiniMax, or point at any custom endpoint that speaks the Anthropic Messages API.

**Local router** - a tiny proxy on `127.0.0.1:3456` that accepts Anthropic Messages requests and translates them to OpenAI-compatible `chat/completions`, complete with streaming, tool calls, and images. You pick a model as `provider,model`, and the router takes care of sending it to the right place.

**Scale usage** - tells Claude Code how big the context window really is, so the usage bar actually makes sense. You can also set a hard cap (*Max context*) and use the (Beta) `[1m]` suffix for `/model` entries.

**Context window declaration** - for a model ID Claude Code does not recognize it assumes 200k tokens and warns about it. ccfg writes the real window into `settings.json` (`CLAUDE_CODE_MAX_CONTEXT_TOKENS`), so the context meter and auto-compact match the model.

**Claude Desktop Router (BETA)** - Claude Code Desktop only accepts `claude-...` model names, so ccfg hands out one fake model ID per provider model (the hash of the pair, so it stays the same) and the router resolves it back to the real provider and model.

**System Prompt hook** - with it on, the router replaces the huge system prompt Claude Code sends (~25-30k tokens) with one of yours: the shortened Lean version built into ccfg, or your own text edited in a built-in nano-style editor (`Router -> System Prompt`). The provider is paid for the smaller prompt and Claude Code's context meter counts it too. "Edit System Prompt" opens with the built-in starting prompt and can start from the live prompt the router recorded.

**WebSearch hook** - when Claude Code wants to search the web, the router answers that request through your favorite search provider (Tavily, Brave, Serper, Exa, or SearXNG), in the original Anthropic format.

**Tools Disable** - hide specific Claude Code tools from the model entirely. It just never sees them, so it won't try to call them. The app keeps a catalog of every tool Claude Code has ever announced.

**`/model` management** - edit your model list (`availableModels`) and import aliases straight from your settings or the router.

**Router autostart** - on Windows the router can start with the system (Registry `Run` + hidden launcher). Toggle it and check whether it's running, right from the TUI.

**Permission modes** - pick Claude Code's `permissions.defaultMode` (manual, accept edits, plan, auto, bypass permissions) and turn its auto mode off (`disableAutoMode`), right from Settings.

**Environment settings** - edit `ANTHROPIC_*` and other environment values in `settings.json` directly. Every save keeps a `.bak` copy, so a bad change is easy to undo.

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

## [Compatibility](claude.req.version)

Tested against Claude Code **v2.1.242 - v2.1.318**

> Remark: this project has stay in Beta, and for now it will remain closed; it might open soon.

---

## License

Distributed under the **PolyForm Noncommercial 1.0.0** license - see [LICENSE](LICENSE.txt). Please keep it that way: non-commercial use only.
