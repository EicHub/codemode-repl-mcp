<!-- codemode-repl-mcp:start -->
## Code Mode First (`codemode-repl-mcp` MCP)

When `codemode-repl-mcp` is configured, treat `mcp__codemode-repl-mcp__repl` (pass `code` and optional `description`) as your unified primary tool for codebase exploration, reading/filtering files, parsing logs/JSON, cross-turn variable reuse, and batch edits across multiple files (configured with a 32 KB output budget; keep intermediate data in JS variables and print only concise summaries). Keep `apply_patch` for localized single-file multi-hunk diffs, and native shell for builds, tests, long-running commands, or single-step `git` (prefix `SHELL_OK=1` if blocked).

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
<!-- codemode-repl-mcp:end -->
