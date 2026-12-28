---
description: Code Mode persistent JS REPL preference for Antigravity (agy)
---

## Code Mode First (`codemode-repl-mcp` MCP)

When `codemode-repl-mcp` is mounted, call `codemode-repl-mcp/repl` directly (pass `code` and optional `description`) for multi-step code search, reading/filtering multiple files, JSON/log parsing, and batch edits. Keep intermediate data in JS variables and print only concise summaries so raw output does not bloat context. Use native `run_command` for long-running background commands, builds, tests, or single-step `git` operations (prefix `SHELL_OK=1` if the enforce hook blocks an intentional shell command).

Built-in REPL globals (no `require`/`import`, no `Buffer`):
- Search: `rg(/pattern/, paths?, {glob, type, ignoreCase, fixedStrings, filesWithMatches, maxCount, context})` and `fd(pattern?, paths?, {extension, type, maxDepth})`. Pass paths as the 2nd arg (or `path`/`paths` in opts). Supports `.lines()`, `.text()`, `.json()`, `.catch()`, `.finally()`.
- Files & dirs: `file(p).text()/.lines()/.slice(start, end)/.head(n)/.tail(n)/.json()/.stat()/.exists()/.edit(old, new)/.write(text)/.append(text)` (1-based inclusive line numbers), `edit(p, old, new, {replaceAll})`, `write(p, text)`, `ls(dir, {hidden, fullPath, withTypes})`, `path`, `pwd()`.
- Shell & stdlib: `` $`cmd` `` or `$(cmd, {cwd, timeout, env, stdin, nothrow})`, use `$("python3 -").stdin(script)` for multi-line Python. `Promise.all` for concurrency; `new TextEncoder().encode(s).length` for UTF-8 byte length.
- Persistence: top-level `const`/`let`/`var` persist across evals; inspect with `vars()`, last value `$_`, overflow cache `_out[id]`.
