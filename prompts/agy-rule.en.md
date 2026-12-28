---
description: Code Mode persistent JS REPL preference for Antigravity (agy)
---

## Code Mode First (`codemode-repl-mcp` MCP)

**Hard KPI: Minimize LLM request steps.** Every extra round-trip re-reads the entire conversation context (`100K–250K` tokens). Pack each exploration, cross-reference, or multi-file refactor phase into **1–2 steps** instead of 4–6 small steps:

- **1-Shot Multi-Hop inside `codemode-repl-mcp/repl`**: **NEVER** spend Step 1 running `rg`/`fd` just to print paths or line numbers and Step 2 slicing/reading them. Inside **one** `repl` call, chain discovery (`fd` / `rg().matches()`) → parallel slicing/reading (`Promise.all(hits.map(h => file(h.file).slice(...)))`) → filtering/deduplicating in JS → printing **one compact structured summary (`< 8.5 KB`)** so it fits cleanly with **0 truncations**.
- **Batch Multi-File Edits + Verify in ONE `repl` call**: When editing `≥ 3` files for a shared refactor or cross-module update, do all reads, transformations, `Promise.all(files.map(p => file(p).edit(...)))`, AND test verification (`await $`...``) in **one `repl` call** instead of 10–30 separate `edit_file` calls across multiple steps.
- **Zero Preflight & Combined Steps**: **NEVER** spend a step just checking file sizes or line counts before reading. When you already know files that require full verbatim reading, call parallel native `read_file` directly (46 KB/file; never `console.log` whole source files in `repl`). If you know files to read verbatim AND need cross-repo searches, emit parallel `read_file` + `repl` **in the same step**.
- **Native `run_command`**: Use only for long-running builds/daemons or single-step `git` (prefix `SHELL_OK=1` if blocked). If a `repl` output ever overflows to `uncut-<id>.txt`, read that path once with `read_file` or slice `_out[id]` selectively.

Built-in REPL globals (no `require`/`import`, no `Buffer`; top-level `const`/`let`/`var` persist across calls):
```ts
// Multi-hop idiom: const hits = await rg(pat, 'src').matches(); await Promise.all(hits.slice(0,8).map(h => file(h.file).slice(Math.max(1, h.line-5), h.line+25)))
rg(pat: string | RegExp, paths?: string | string[], opts?: { glob?, type?, ignoreCase?, smartCase?, fixedStrings?, filesWithMatches?, maxCount?, context?, count?, json?, hidden?, noIgnore?, maxDepth? }): QueryPromise // .matches() -> Promise<{file,line,text}[]>, .lines(), .text(), .json()
fd(pat?: string | null, paths?: string | string[], opts?: { extension?, type?, maxDepth?, exclude?, fullPath?, glob?, maxResults?, hidden?, noIgnore? }): QueryPromise // pat is regex (use { extension: 'py' } or { glob: true } for '*.py')
file(p: string): { text(): Promise<string>; lines(): Promise<string[]>; slice(start: number, end?: number): Promise<string>; head(n?: number): Promise<string>; tail(n?: number): Promise<string>; json(): Promise<any>; stat(): Promise<{ size: number; isFile: boolean; isDirectory: boolean }>; exists(): Promise<boolean>; edit(old: string, next: string, opts?: { replaceAll?: boolean }): Promise<number>; write(s: string): Promise<string>; append(s: string): Promise<string> } // slice is 1-based inclusive
ls(dir?: string, opts?: { hidden?: boolean; fullPath?: boolean; withTypes?: boolean }): Promise<string[] | { name: string; path?: string; isFile: boolean; isDirectory: boolean; isSymbolicLink: boolean }[]> // boolean properties, NOT methods
edit(p: string, old: string, next: string, opts?: { replaceAll?: boolean }): Promise<number>; write(p: string, s: string): Promise<string>; pwd(): string; path: PathAPI
$(cmd: string, opts?: { cwd?, timeout?, env?, stdin?, nothrow? }): ShellPromise // or $`cmd`; use $("python3 -").stdin(script) for multi-line Python
// Concurrency & state: Promise.all(...), new TextEncoder().encode(s).length, vars(), $_, _out[id]
```
