<!-- codemode-repl-mcp:start -->
## Code Mode First (`codemode-repl-mcp` MCP)

When `codemode-repl-mcp` is configured, prefer `mcp__codemode-repl-mcp__repl` (pass `code` and optional `description`) for multi-step codebase search, reading/filtering multiple files, parsing logs/JSON, and batch edits. Keep intermediate data in JS variables and print only concise summaries so raw output stays out of context. Use native shell commands for single-step `git`, builds, tests, or long-running processes (prefix `SHELL_OK=1` if the enforce hook blocks an intentional shell command).

Built-in REPL globals (no `require`/`import`, no `Buffer`):
- Search: `rg(/pattern/, paths?, {glob, type, ignoreCase, fixedStrings, filesWithMatches, maxCount, context})`, `fd(pattern?, paths?, {extension, type, maxDepth})`. Supports `.lines()`, `.text()`, `.json()`, `.catch()`, `.finally()`.
- Files: `file(p).text()/.lines()/.slice(start, end)/.head(n)/.tail(n)/.json()/.stat()/.exists()/.edit(old, new)/.write(text)/.append(text)` (1-based inclusive), `edit(p, old, new, {replaceAll})`, `write(p, text)`, `ls(dir, {hidden, fullPath, withTypes})`, `path`, `pwd()`.
- Shell & concurrency: `` $`cmd` `` / `$(cmd, {cwd, timeout, env, stdin, nothrow})`, `$("python3 -").stdin(script)` for multi-line Python, `Promise.all(...)` for parallel IO, `new TextEncoder().encode(s).length` for byte counts.
- Persistence: top-level `const`/`let`/`var` survive across turns; use `vars()`, `$_`, `_out[id]`.
<!-- codemode-repl-mcp:end -->
