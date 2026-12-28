# codemode-repl-mcp

[![CI](https://github.com/EicHub/codemode-repl-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/EicHub/codemode-repl-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[中文文档](./README.zh-CN.md) · [AI Agent Install Guide (EN)](./AGENT_INSTALL.md) · [给 AI 的安装手册 (中文)](./AGENT_INSTALL.zh-CN.md)

A lightweight, persistent JavaScript REPL MCP server that brings **Claude Code-style Code Mode** to **Codex** and **Antigravity (`agy`)**.

Instead of bouncing 10–15 sequential tool calls (`rg` → `read_file` → `read_file` → `edit_file` → shell) through the model context window, the agent writes one short top-level-`await` JavaScript snippet, runs searches/reads/filters/batch edits in parallel inside a persistent `node:vm` worker, keeps intermediate data in memory, and returns only a compact summary.

- **Minimal footprint**: Pure Node.js ESM (`>=24`), only **1** npm dependency (`acorn`), hand-written JSON-RPC 2.0 stdio MCP server.
- **Built for Codex & Antigravity (`agy`)**: Ships with resident prompt templates (survive context compaction), an optional zero-dependency `PreToolUse` enforce hook, and an idempotent installer designed to be run directly by your AI agent.
- **Bounded context**: Default **9,600 UTF-8 byte** output budget with 70/30 head-tail truncation and full overflow saved to `_out[id]` and disk.

---

## Let Your AI Install It (Recommended)

You do not need to configure JSON/TOML or hooks by hand. Clone this repo (or point your agent to the repo URL/path) and paste **one prompt** into **Codex** or **Antigravity (`agy`)**:

> Read `AGENT_INSTALL.md` in `https://github.com/EicHub/codemode-repl-mcp` and install `codemode-repl-mcp` for my current agent (including the MCP server, global prompt rules, and the PreToolUse enforce hook). Run the verification checks when done and tell me when to restart.

For Chinese prompt & hook nudges, add `Use --lang zh`.

- Full machine-readable runbook for agents: [`AGENT_INSTALL.md`](./AGENT_INSTALL.md) / [`AGENT_INSTALL.zh-CN.md`](./AGENT_INSTALL.zh-CN.md)

---

## Why Code Mode?

Traditional tool-calling loops pay for every intermediate step twice: extra LLM round-trip latency **and** raw search/file/command dumps permanently added to the conversation history (re-read on every future turn).

With `codemode-repl-mcp`:

```js
// 1 LLM turn instead of 15+ tool calls:
const files = await rg(/DEPRECATED_API/, 'src', { filesWithMatches: true }).lines()
const contents = await Promise.all(files.map(p => file(p).text()))
const summary = files.map((p, i) => ({
  file: p,
  hits: contents[i].split('\n').filter(l => l.includes('DEPRECATED_API')).length,
}))
console.log(summary)
```

### Real-World Benchmarks (450 Production Evals, Zero Fine-Tuning)

Measured across **6 real multi-hour engineering sessions** on Antigravity (`agy` / Gemini, zero model fine-tuning for this MCP; synthetic smoke tests excluded):

| Metric | All 6 Sessions (`n=450`) | Session A (`n=194`, multi-repo app) | Session B (`n=181`, tooling monorepo) | What it proves |
|---|---:|---:|---:|---|
| **Multi-op evals (`≥2 ops`)** | **65.6%** (295) | 51% (98) | **87%** (157) | Avg **2.83 ops/eval** (Session B: **3.71**), peak **18 ops** in 1 turn |
| **Heavy batching (`≥4 ops`)** | **30.2%** (136) | — | — | Nearly 1/3 of calls collapse 4–18 traditional tool turns into 1 |
| **Multi-hop chains (`depth ≥ 2`)** | **52.9%** (238) | 35% (67) | **75%** (135) | Step 2 consumes Step 1's output (parallel native tools cannot do this) |
| **In-eval `Promise.all` concurrency** | **29.1%** (131) | **44%** (86) | 18% (32) | Concurrent IO/shell fan-out without waiting for another model turn |
| **In-memory filter / parse / aggregate** | **57.1%** (257) | 41% (79) | **71%** (128) | Intermediate raw dumps stay in JS RAM instead of polluting context |
| **Cross-turn variable reuse** | **66.9%** (301) | 53% (100) | **82%** (148) | Top-level `const`/`let` persist naturally — no re-reading files |
| **Success rate (after ergonomic API alignment)** | **93.5%** (`333/356`) | 93.3% | 93.9% | Up from 86.2% before aligning intuitive JS APIs; genuine JS/await mistakes **< 3%** |

**Concrete examples from real sessions:**
- **18 chained steps → 1 eval (660 chars returned)**: Updated a milestone state, created 2 parent work items, parsed their returned IDs, created 4 dependent child items, and launched them in parallel — returning only a 660-character receipt to context.
- **13-file header audit → 1 eval**: Looped over 13 hook scripts in JS, extracted only the first 50 lines of each into a summary object, replacing 13+ sequential `read_file` turns.
- **Native tool replacement & cache stability**: In Session A, the model made **194** `repl` calls vs only **29** native `read_file`/`edit_file`/`run_command` calls; prompt cache hit rate stayed at **96.6%–97.1%** across 247–319 steps, with median eval output at **3.5K chars** (p90 **9.3K**, safely capped by the 9,600-byte budget).
- **Why the enforce hook matters**: Across long sessions, the `PreToolUse` hook intercepted **13–30** habit-driven native shell fallbacks per session. Models rarely called explicit meta-helpers (`vars()`/`$_`/`_out` used only 4/450 times), yet reused persisted top-level variables in **66.9%** of calls — confirming that natural JS ergonomics beat custom meta-commands.

---

## Manual Quick Start

### Prerequisites
- **Node.js `>= 24`**
- **`ripgrep` (`rg`)** and **`fd`** (or `fdfind` on Debian/Ubuntu) on `PATH`
- **Bash** (`/bin/bash`, or set `CODE_MODE_SHELL_BIN`)

### Install

```bash
git clone https://github.com/EicHub/codemode-repl-mcp.git codemode-repl-mcp
cd codemode-repl-mcp
npm install
npm test

# Install for Antigravity (agy) — MCP + global rule + enforce hook
node scripts/install.mjs --target agy --hook --check

# Install for Codex — MCP + AGENTS.md block + hooks.json + features.hooks=true
node scripts/install.mjs --target codex --hook --check

# Or install for both (add --lang zh for Chinese prompt & hook messages)
node scripts/install.mjs --target all --hook --check
```

Then **restart your Codex / Antigravity session** so the new MCP server and hooks load.

### Uninstall

```bash
node scripts/install.mjs --target all --uninstall
```

---

## Why the Optional `PreToolUse` Enforce Hook Matters

Because LLMs were trained heavily on native shell commands (`rg`, `grep`, `find`, `cat`, `sed`, `python3 -c`, `for ... do`), **prompt rules alone are often overridden by muscle memory** in long sessions.

`hooks/enforce-repl.mjs` is a standalone, zero-dependency Node.js `PreToolUse` hook for both **Antigravity (`agy`)** and **Codex**:
- **Blocks** bare exploration commands (`rg`, `fd`, `grep`, `find`, `cat`, `head`, `tail`, `sed`, `awk`, `wc`, `tree`, `jq`, `yq`), shell loops (`for`/`while`/`until`), and inline scripts (`python3 -c`, `node -e`, etc.), nudging the model to call `codemode-repl-mcp/repl` instead.
- **Allows** builds, tests, `git`, package managers, and any command prefixed with **`SHELL_OK=1`** (instant escape hatch).
- **Auto-bypasses** commands running inside the REPL (`CODE_MODE_MCP_INSIDE=1`), subagents (`agent_id`), remote targets, or whenever `codemode-repl-mcp` is disabled/absent in your client config.

---

## REPL Primitives Reference

MCP tools exposed:
- `repl({ code, description?, cwd?, timeout_ms? })` — evaluates JS with top-level `await`, `return`, and persistent top-level `const`/`let`/`var`/`function`/`class`. Default timeout `60000` ms (`1000`–`300000`).
- `repl_reset({})` — clears VM state and `_out` cache.

All built-ins are injected directly as globals (**`require` and `import` are intentionally disabled**; there is no Node `Buffer` inside the VM):

| Primitive | Usage |
|---|---|
| `rg(pattern, paths?, opts?)` | Runs `ripgrep`. Accepts `/regex/ig` or string, path(s) as 2nd arg or `opts.path`/`opts.paths`. Options: `glob`, `type`, `typeNot`, `ignoreCase`, `smartCase`, `fixedStrings`, `filesWithMatches`, `maxCount`, `context`, `beforeContext`, `afterContext`, `count`, `json`, `lineNumber`, `noFilename`, `withFilename`, `hidden`, `noIgnore`, `maxDepth`, `timeout`, `cwd`. Chain `.lines()`, `.text()`, `.json()`, `.nothrow()`, `.catch()`, `.finally()`. |
| `fd(pattern?, paths?, opts?)` | Runs `fd`/`fdfind`. Options: `extension`, `type`, `maxDepth`, `minDepth`, `exclude`, `fullPath`, `glob`, `maxResults`, `hidden`, `noIgnore`, `ignoreCase`, `caseSensitive`, `absolutePath`, `follow`, `timeout`, `cwd`. Same result helpers as `rg`. |
| `file(path)` | `.text()` / `.read()`, `.lines()`, `.json()`, `.head(n=20)`, `.tail(n=20)`, `.slice(start, end?)` (1-based inclusive), `.bytes()` (Uint8Array, 16 MiB cap), `.stat()`, `.exists()`, `.write(s)`, `.append(s)`, `.edit(old, new, {replaceAll?})`. Per-path write lock serializes concurrent edits inside `Promise.all`. |
| `edit(p, old, new, opts?)` / `write(p, s)` | Shorthand top-level file write/edit. `edit` requires exactly 1 match unless `{ replaceAll: true }`. |
| `ls(dir='.', opts?)` / `pwd()` / `path` | Directory listing (`hidden`, `fullPath`, `withTypes`), current working directory, and pure-VM POSIX `path` (`join`, `resolve`, `relative`, `dirname`, `basename`, `extname`, `parse`, `format`). |
| `` $`cmd` `` / `$(cmd, opts?)` | Tagged template safely single-quotes interpolated args (arrays expand to multiple args). `$(cmd, opts?)` runs raw Bash. Supports `.stdin(text)`, `.cwd(dir)`, `.env(obj)`, `.timeout(ms)`, `.nothrow()`, `.quiet()`, `.text()`, `.lines()`, `.json()`, `.stderr()`, `.combined()`. Throws `ShellError` on non-zero exit unless `.nothrow()`. |
| State & Output | Top-level bindings persist across calls. Header shows `[eval #N · 12ms · vars: a(42), b(3K)]`. Inspect all with `vars()`, last return value `$_` / `_last`, truncated full output `_out[id]`. |
| Standard Globals | `console` / `log`, `TextEncoder`, `TextDecoder`, `btoa`, `atob`, `URLSearchParams`, `structuredClone`, `performance.now()`, `queueMicrotask`, `sleep(ms)`. |

---

## Configuration & Environment Variables

| Env Var | Default | Description |
|---|---|---|
| `CODE_MODE_MAX_OUTPUT_BYTES` | `9600` | Max UTF-8 bytes returned per eval before 70/30 head-tail truncation & overflow file |
| `CODE_MODE_MAX_CMD_BYTES` | `16777216` (16 MiB) | Max combined stdout+stderr bytes buffered per child process |
| `CODE_MODE_SCRATCH_DIR` | `<os.tmpdir()>/codemode-repl-mcp` | Directory storing truncated `uncut-<id>.txt` overflow files (`0700`/`0600`) |
| `CODE_MODE_RG_BIN` | auto (`rg`) | Override `ripgrep` binary path |
| `CODE_MODE_FD_BIN` | auto (`fd` / `fdfind`) | Override `fd` binary path |
| `CODE_MODE_SHELL_BIN` | `/bin/bash` | Override shell binary used by `$` |
| `CODE_MODE_HOOK_CMD` | *(unset / disabled)* | Optional external PreToolUse/PostToolUse hook command invoked before `Bash`/`Read` and after `Edit`/`Write` inside the REPL |
| `CODE_MODE_HARNESS` | `agy` | Passed to optional `CODE_MODE_HOOK_CMD` payload (`agy` or `codex`) |

---

## Architecture & Security Boundary

- `src/mcp.mjs`: Serialized JSON-RPC 2.0 stdio server with request cancellation (`notifications/cancelled`).
- `src/runtime.mjs` + `src/worker.mjs`: Executes code inside a `node:worker_threads` worker holding a `node:vm` context (`codeGeneration: { strings: false, wasm: false }`). All host I/O crosses a string-serialized bridge; neither host Promises nor host Error prototypes enter the VM.
- `src/transform.mjs`: Uses `acorn` AST parsing to rewrite top-level `const`/`let`/`var`/`function`/`class` bindings onto the persistent context and auto-return the trailing expression.
- `src/process.mjs`: Spawns detached process groups (`setsid`) with bounded pipe draining and `SIGTERM` → 120ms → `SIGKILL` cleanup on timeout or cancellation.
- **Trust model**: Designed for **trusted local developer sessions** (the same trust boundary as your local Codex / Antigravity agent). Node's `vm` module prevents accidental host leakage and infinite-loop hangs (worker is terminated and reset on timeout), **not** hostile OS-level sandboxing.

## License

[MIT](./LICENSE)
