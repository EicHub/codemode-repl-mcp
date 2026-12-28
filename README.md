# codemode-repl-mcp

[![CI](https://github.com/EicHub/codemode-repl-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/EicHub/codemode-repl-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[中文文档](./README.zh-CN.md) · [AI Agent Install Guide (EN)](./AGENT_INSTALL.md) · [给 AI 的安装手册 (中文)](./AGENT_INSTALL.zh-CN.md)

A lightweight, persistent JavaScript REPL MCP server that brings **Claude Code / Codex-style Code Mode** to **Antigravity (`agy`)**.

> **Why Antigravity (`agy`) only?** Claude Code and modern Codex (`gpt-5.6+` / `gpt-6.*`, `code_mode_only`) already ship built-in first-party Code Mode (`REPL` / V8 `exec`). Antigravity (`agy`) still runs a traditional tool-calling loop, so `codemode-repl-mcp` is focused specifically on bringing Code Mode to `agy` — complete with `.d.ts` resident prompt rules, a zero-dependency `PreToolUse` enforce hook, and an idempotent installer designed for your AI agent to run directly.

Instead of bouncing 10–15 sequential tool calls (`rg` → `read_file` → `read_file` → `edit_file` → shell) through the model context window, the agent writes one short top-level-`await` JavaScript snippet, runs searches/reads/filters/batch edits in parallel inside a persistent `node:vm` worker, keeps intermediate data in memory, and returns only a compact summary.

- **Minimal footprint**: Pure Node.js ESM (`>=24`), only **1** npm dependency (`acorn`), hand-written JSON-RPC 2.0 stdio MCP server.
- **Tuned for Antigravity (`agy`)**: Ships with compact `.d.ts` global rules (survive context compaction), explicit `read_file` vs `repl` tool division, and an optional zero-dependency `PreToolUse` enforce hook.
- **Bounded context**: Defaults to **9,600 UTF-8 bytes** per eval (staying cleanly below `agy`'s ~10 KB MCP spill-to-file cliff), with 70/30 head-tail truncation and full overflow saved to `_out[id]` and disk (`uncut-<id>.txt`).

---

## Let Your AI Install It (Recommended)

You do not need to configure JSON or hooks by hand. Paste **one prompt** into **Antigravity (`agy`)**:

> Read `AGENT_INSTALL.md` in `https://github.com/EicHub/codemode-repl-mcp` and install `codemode-repl-mcp` for Antigravity (including the MCP server, global prompt rule, and the PreToolUse enforce hook). Run the verification checks when done and tell me when to restart.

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

---

## How It Differs from Native Claude Code / Codex (Host Limitations)

Because `codemode-repl-mcp` runs as a third-party MCP server inside Antigravity (`agy`), three host-level constraints shape the current implementation compared to first-party Code Mode in Claude Code and modern Codex:

1. **~10 KB MCP spill-to-file cliff vs. 46 KB parallel native `read_file`**: `agy` spills any MCP response larger than ~10 KB to a file and requires an extra turn to inspect it, whereas native `read_file` returns up to 46 KB directly and runs in parallel. To stay below that cliff, `codemode-repl-mcp` caps output at **9,600 UTF-8 bytes** and splits responsibilities in the prompt: use `repl` for search, filtering, aggregation, log/JSON parsing, and batch edits; use parallel native `read_file` when reading full verbatim source files.
2. **Outer native tools stay visible alongside MCP**: Native Code Mode in Claude Code and Codex replaces outer tools with a single unified JS orchestrator. In `agy`, all outer tools (`run_command`, `read_file`, `edit_file`, etc.) remain exposed alongside the MCP schema, adding **+914 tokens** of fixed prompt/schema overhead per request and requiring an optional `PreToolUse` enforce hook to keep the model from falling back to raw shell commands.
3. **No first-class host tool bridge or dual output channels**: Native Code Mode invokes host tools (`tools.*`) inside the VM and separates explicit context output (`log()` / `text()`) from hidden debug logs. Over MCP today, `repl` exposes its own `rg`/`fd`/`file`/`$` primitives and returns one bounded text payload.

If future Antigravity (`agy`) releases raise the ~10 KB MCP response threshold or allow first-class unified Code Mode without outer-tool duplication, the same workflows will deliver substantially larger turn, latency, and token savings.

---

## Controlled A/B Benchmarks & Real-World Telemetry (Strictly Audited)

> **Methodology**: Every number below comes directly from provider-reported token logs (`transcript_full.jsonl`), `acorn` AST parsing, or exact disk `stat` bytes — **zero counterfactual estimates, zero handicapped baselines**. Both arms run the exact same model (`Gemini Neon Medium` on `agy`), identical prompts, and isolated workspaces. The **Native** arm keeps all native tools (`read_file`, `edit_file`, `run_command` including `rg`, `fd`, and inline `python3`). Results are reported **per scenario** (never summed across heterogeneous tasks) and explicitly include neutral and negative controls.

### 1. Autonomous Exploratory Engineering (Zero Paths, Zero Function Names, Zero Step Hints)

Prompts give **only symptoms, business goals, and acceptance criteria** — matching real interactive sessions and subagent tasks:

| Scenario (Zero-Hint Exploratory) | Arm | Model Steps | `cache_read` | Uncached Input | Output | Peak Context (Growth) | Full Tool Bytes | Wall | REPL (Err / Trunc) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| **E3: Large Production Repo (~250+ files, 8 turns, read-only)** | Native | 38 | 5,693K | 282.8K | 45.4K | 273.9K (+259.4K) | 753.8 KB | 570s | 0 |
| | **codemode-repl-mcp** | **31 (-18.4%)** | **3,478K (-38.9%)** | **198.8K (-29.7%)** | 46.5K | **192.0K (+176.0K, -32.2%)** | **440.9 KB (-41.5%)** | **495s (-13.3%)** | 21 (**0 err** / 12 trunc; 71 `.matches()`) |
| **E1: Bugfix + Cross-Cutting Feature (39 files / 20 KB, 10 turns)** | Native | 29 | 1,272K | 110.4K | 56.6K | 83.2K (+71.4K) | 48.0 KB | 481s | 0 *(14/14 pass; 1 missed site)* |
| | **codemode-repl-mcp** | **23 (-20.7%)** | **1,091K (-14.2%)** | **106.0K (-4.0%)** | **55.8K** | 89.0K (+75.7K) | 61.2 KB | **470s (-2.2%)** | 8 (**0 err** / 2 trunc; **15/15 pass, 0 missed**) |
| **E2: Security & Arch Audit — Small Repo (20 files / 192 KB, 8 turns)** | Native | 14 | 667K | 157.0K | 48.7K | 100.0K (+87.3K) | 124.8 KB | 445s | 0 *(20 files read directly)* |
| | **codemode-repl-mcp** | 15 | 811K *(+21.5%)* | 159.2K | 53.8K | 106.7K (+92.4K) | **124.5 KB (-0.2%)** | 453s | 1 (**0 err** / 2 trunc; 20 native reads) |

### 2. Data-Heavy, Batch-Edit, Multi-Artifact Workflows & Boundary Controls

| Scenario | Arm | Model Steps | `cache_read` | Uncached Input | Output | Peak Context (Growth) | Full Tool Bytes | Wall | Notes |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| **S2: Large NDJSON Log & Trace Forensics (6.8 MB, 8 turns)** | Native | 19 | 388.8K | 62.5K | 10.7K | 32.2K (+20.4K) | 28.3 KB | 169s | Native wrote `python3` in bash on 7/8 turns |
| | **codemode-repl-mcp** | **18** | **348.7K (-10.3%)** | **56.7K (-9.3%)** | **10.1K (-5.1%)** | **30.6K (+18.0K, -11.9%)** | **24.1 KB (-15.0%)** | **166s** | **0 err**, 100% ground-truth match; parsed 24K lines once in RAM |
| **S3: Multi-File API Migration (12 modules + 4 tests, 6 turns)** | Native | 14 | 225.1K | 44.9K | 6.1K | 23.9K (+12.2K) | 15.0 KB | 115s | All tests pass |
| | **codemode-repl-mcp** | **14** | **211.5K (-6.0%)** | 47.5K | **5.4K (-11.4%)** | **22.6K (+9.9K, -19.4%)** | **10.8 KB (-28.2%)** | **115s** | **0 err**, all tests pass |
| **Real Multi-Artifact Audit (42 SQL views + catalog + code, 10 turns)** | Native | 28 | 1,585.9K | 119.2K | 19.0K | 87.0K (+59.9K) | — | 282s | 18 native `read_file` calls in T4/T6 |
| | **codemode-repl-mcp** | **28** | **1,387.5K (-12.5%)** | **104.2K (-12.6%)** | 20.8K | **74.2K (+46.5K, -22.3%)** | — | 283s | **-14.6% peak context**, 1 err |
| **S1: Multi-Module Audit (552 KB, 8 turns)** | Native | 17 | 328.9K | 56.7K | 10.1K | 32.3K (+20.6K) | 33.5 KB | 151s | Native ran `python3 -c` on 6/8 turns |
| | **codemode-repl-mcp** | **15 (-11.8%)** | 348.3K *(+5.9%)* | **56.3K (-0.7%)** | 13.2K | 37.2K (+24.0K) | **32.6 KB (-2.6%)** | 166s | **0 err**, 100% ground-truth match; fewer steps than native |
| **S4: Control — Single-File Bug Fix (2 turns)** | Native | 6 | 59.3K | 24.8K | 3.2K | 15.6K (+3.9K) | 2.5 KB | 60s | Baseline |
| | **codemode-repl-mcp** | 6 | 62.2K *(+4.9%)* | 25.5K | **2.8K** | 16.1K (+3.5K) | 2.4 KB | **54s** | **0 REPL calls, 0 hook blocks**; isolates exact **+914 tok** fixed install overhead |
| **S5: Negative Control — Guided Full-Repo Read (20 files / 192 KB, 14 turns)** | Native | 20 | 1,234.9K | 106.9K | 47.5K | 99.5K (+87.8K) | 126.4 KB | 422s | Native eagerly read all 20 files in T1 (51K ctx), then 0 tools T2–T10 |
| | **codemode-repl-mcp** | 30 | 1,612.4K *(+30.6%)* | 124.5K | 48.7K | 107.2K (+94.5K) | 143.7 KB | 486s | Kept T1 at 21K (-59%), but later turns still required reading all 20 files verbatim |

### 3. Real Multi-Hour Production Telemetry (4 `agy` Sessions, `n=540` REPL Evals, AST-Audited)

Audited across **4 real multi-hour `agy` sessions** (`214` user turns, `1,194` planner steps, `540` REPL calls; 539/540 AST-parsed with `acorn`):

| Verified Metric (Direct Measurement — Zero Estimation) | Value | Notes |
|---|---:|---|
| **Multi-operation consolidation (`≥2` host ops / `Promise.all` / loop)** | **66.7%** (`360/540`) | Includes **170** `Promise.all` parallel batches and **40** host-op loops |
| **Explicit search / list / file-read evals** | **55.6%** (`300/540`) | **186** combine `≥2` such ops; **93** combine search/list + file read in 1 eval |
| **Strict AST data-dependent multi-hop (`depth ≥ 2`)** | **6.5%** (`35/540`) | Statement B consumes a variable bound by an earlier awaited Statement A; max depth **5** |
| **Cross-turn persistent variable reuse** | **61.5%** (`332/540`) | **71.4%** (`324/454`) in the two longest sessions |
| **Exact disk-read → context byte compression** | **6.07×** (`-83.5%`) | Across **154** literal-path file-reading evals: **6,575 KB** on disk → **1,083 KB** returned into context |
| **Eval success rate** | **90.6%** (`489/540`) | **0** JS return-type errors across controlled A/B runs (`0/37`) using `.d.ts` declarations |

### 4. Practical Guidance: Where It Wins vs. Where Native Tools Win

- **Big wins on large repos & cross-cutting work**: On `E3` (~250+ files, 8 turns), structured multi-hop `rg().matches() → file().slice()` beat Native on every turn — cutting steps **-18.4%** (`31` vs `38`), `cache_read` **-38.9%** (**-2.22M tokens**), uncached input **-29.7%**, context growth **-32.2%** (**-83.4K smaller peak**), tool bytes **-41.5%**, and wall time **-13.3%** with **0 errors**. On `E1` (bugfix + cross-cutting refactor), batching all edits and test runs inside `repl` cut steps **-20.7%** (`23` vs `29`) and `cache_read` **-14.2%** while catching an extra hardcoded site Native missed (**15/15** tests pass vs 14/14).
- **Consistent savings on data forensics, batch refactors & multi-artifact audits**: `S2` (6.8 MB NDJSON: **-10.3% `cache_read`**, **-11.9% growth**), `S3` (12-module migration: **-6.0% `cache_read`**, **-19.4% growth**, **-28.2% tool bytes**), and the 42-view multi-artifact audit (**-12.5% `cache_read`**, **-22.3% growth**).
- **When native tools win**: Small repos (`< 200 KB`, like `E2`/`S5`) where parallel native `read_file` loads all 20 files directly in 1–2 steps, or 1–2 turn single-file edits (`S4`: 0 REPL calls, **+914 tok** fixed install overhead).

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

# Install for Antigravity (agy) — MCP + global rule + enforce hook (add --lang zh for Chinese)
node scripts/install.mjs --hook --check
```

Then **restart your Antigravity (`agy`) session** so the new MCP server and hooks load.

### Uninstall

```bash
node scripts/install.mjs --uninstall
```

---

## Why the Optional `PreToolUse` Enforce Hook Matters

Because LLMs were trained heavily on native shell commands (`rg`, `grep`, `find`, `cat`, `sed`, `python3 -c`, `for ... do`), **prompt rules alone are often overridden by muscle memory** in long sessions.

`hooks/enforce-repl.mjs` is a standalone, zero-dependency Node.js `PreToolUse` hook for **Antigravity (`agy`)**:
- **Blocks** bare exploration commands (`rg`, `fd`, `grep`, `find`, `cat`, `head`, `tail`, `sed`, `awk`, `wc`, `tree`, `jq`, `yq`), shell loops (`for`/`while`/`until`), and inline scripts (`python3 -c`, `node -e`, etc.), nudging the model to call `codemode-repl-mcp/repl` instead.
- **Allows** builds, tests, `git`, package managers, and any command prefixed with **`SHELL_OK=1`** (instant escape hatch).
- **Auto-bypasses** commands running inside the REPL (`CODE_MODE_MCP_INSIDE=1`) or whenever `codemode-repl-mcp` is disabled/absent in `~/.gemini/config/mcp_config.json`.

---

## REPL Primitives Reference

MCP tools exposed:
- `repl({ code, description?, cwd?, timeout_ms? })` — evaluates JS with top-level `await`, `return`, and persistent top-level `const`/`let`/`var`/`function`/`class`. Default timeout `60000` ms (`1000`–`300000`).
- `repl_reset({})` — clears VM state and `_out` cache.

All built-ins are injected directly as globals (**`require` and `import` are intentionally disabled**; there is no Node `Buffer` inside the VM):

| Primitive | Usage |
|---|---|
| `rg(pattern, paths?, opts?)` | Runs `ripgrep`. Accepts `/regex/ig` or string, path(s) as 2nd arg or `opts.path`/`opts.paths`. Options: `glob`, `type`, `typeNot`, `ignoreCase`, `smartCase`, `fixedStrings`, `filesWithMatches`, `maxCount`, `context`, `beforeContext`, `afterContext`, `count`, `json`, `lineNumber`, `noFilename`, `withFilename`, `hidden`, `noIgnore`, `maxDepth`, `timeout`, `cwd`. Chain `.matches()` (`Promise<{file,line,text}[]>` via `rg --json`), `.lines()`, `.text()`, `.json()`, `.nothrow()`, `.catch()`, `.finally()`. |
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
| `CODE_MODE_HARNESS` | `agy` | Passed to optional `CODE_MODE_HOOK_CMD` payload |

---

## Architecture & Security Boundary

- `src/mcp.mjs`: Serialized JSON-RPC 2.0 stdio server with request cancellation (`notifications/cancelled`).
- `src/runtime.mjs` + `src/worker.mjs`: Executes code inside a `node:worker_threads` worker holding a `node:vm` context (`codeGeneration: { strings: false, wasm: false }`). All host I/O crosses a string-serialized bridge; neither host Promises nor host Error prototypes enter the VM.
- `src/transform.mjs`: Uses `acorn` AST parsing to rewrite top-level `const`/`let`/`var`/`function`/`class` bindings onto the persistent context and auto-return the trailing expression.
- `src/process.mjs`: Spawns detached process groups (`setsid`) with bounded pipe draining and `SIGTERM` → 120ms → `SIGKILL` cleanup on timeout or cancellation.
- **Trust model**: Designed for **trusted local developer sessions** (the same trust boundary as your local Antigravity agent). Node's `vm` module prevents accidental host leakage and infinite-loop hangs (worker is terminated and reset on timeout), **not** hostile OS-level sandboxing.

## License

[MIT](./LICENSE)
