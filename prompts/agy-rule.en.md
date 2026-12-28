---
description: Code Mode persistent JS REPL preference for Antigravity (agy)
---

## Code Mode First (`codemode-repl-mcp` MCP)

When `codemode-repl-mcp` is mounted, split work cleanly by tool strengths:
- **Use `codemode-repl-mcp/repl`** (pass `code` and optional `description`) for multi-step codebase search (`rg`/`fd`), filtering/aggregating across many files, parsing logs/JSON, locating symbols/call-sites, extracting concise snippets (`< 9.6 KB`), cross-turn variable reuse, and batch edits across multiple files.
- **Use parallel native `read_file`** (up to 46 KB/file; batch multiple files in one turn) whenever you already know the target files and need to read their full source verbatim. **Never** dump full source files via `console.log` in `repl` — `repl` caps output at 9.6 KB to avoid host spill-to-file, so dumping whole files causes truncation and costly extra turns. If a `repl` output overflows to `uncut-<id>.txt` and you need the full text, read that path once with `read_file` (or slice `_out[id]` selectively).
- **Use `run_command`** for builds, tests, long-running background commands, or single-step `git` (prefix `SHELL_OK=1` if blocked).

Built-in REPL globals (no `require`/`import`, no `Buffer`; top-level `const`/`let`/`var` persist across calls):
```ts
// Always chain .lines()/.text() for arrays/strings; bare await returns { text, lines, ok, json() }
rg(pat: string | RegExp, paths?: string | string[], opts?: { glob?, type?, ignoreCase?, smartCase?, fixedStrings?, filesWithMatches?, maxCount?, context?, count?, json?, hidden?, noIgnore?, maxDepth? }): QueryPromise
fd(pat?: string | null, paths?: string | string[], opts?: { extension?, type?, maxDepth?, exclude?, fullPath?, glob?, maxResults?, hidden?, noIgnore? }): QueryPromise
file(p: string): { text(): Promise<string>; lines(): Promise<string[]>; slice(start: number, end?: number): Promise<string>; head(n?: number): Promise<string>; tail(n?: number): Promise<string>; json(): Promise<any>; stat(): Promise<{ size: number; isFile: boolean; isDirectory: boolean }>; exists(): Promise<boolean>; edit(old: string, next: string, opts?: { replaceAll?: boolean }): Promise<number>; write(s: string): Promise<string>; append(s: string): Promise<string> } // slice is 1-based inclusive
ls(dir?: string, opts?: { hidden?: boolean; fullPath?: boolean; withTypes?: boolean }): Promise<string[] | { name: string; path?: string; isFile: boolean; isDirectory: boolean; isSymbolicLink: boolean }[]> // boolean properties, NOT methods
edit(p: string, old: string, next: string, opts?: { replaceAll?: boolean }): Promise<number>; write(p: string, s: string): Promise<string>; pwd(): string; path: PathAPI
$(cmd: string, opts?: { cwd?, timeout?, env?, stdin?, nothrow? }): ShellPromise // or $`cmd`; use $("python3 -").stdin(script) for multi-line Python
// Concurrency & state: Promise.all(...), new TextEncoder().encode(s).length, vars(), $_, _out[id]
```
