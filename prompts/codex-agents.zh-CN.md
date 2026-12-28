<!-- codemode-repl-mcp:start -->
## 代码执行优先（`codemode-repl-mcp` MCP）

当 `codemode-repl-mcp` 已配置时，多步检索、批量读文件、大输出过滤/解析与批量编辑优先调用 `mcp__codemode-repl-mcp__repl`（传 `code` 与可选 `description`），把中间结果留在 JS 变量里只打印摘要，避免无关原文塞满上下文。单步 `git`、构建、测试或长耗时任务仍用原生终端（如被强制 Hook 拦下且确需原生 shell，加 `SHELL_OK=1` 前缀）。

内置全局原语（禁用 `require`/`import`，无 `Buffer`）：
- 检索：`rg(/正则/, 路径?, {glob, type, ignoreCase, fixedStrings, filesWithMatches, maxCount, context})`、`fd(pat?, 路径?, {extension, type, maxDepth})`，支持 `.lines()`、`.text()`、`.json()`、`.catch()`、`.finally()`。
- 文件：`file(p).text()/.lines()/.slice(起, 止)/.head(n)/.tail(n)/.json()/.stat()/.exists()/.edit(old, new)/.write(text)/.append(text)`（行号 1 基闭区间），`edit(p, old, new, {replaceAll})`、`write(p, text)`、`ls(dir, {hidden, fullPath, withTypes})`、`path`、`pwd()`。
- 命令与并发：`` $`cmd` `` / `$(cmd, {cwd, timeout, env, stdin, nothrow})`，多行 Python 用 `$("python3 -").stdin(script)`，并发用 `Promise.all(...)`，字节数用 `new TextEncoder().encode(s).length`。
- 跨轮持久化：顶层 `const`/`let`/`var` 跨轮保留，配合 `vars()`、`$_`、`_out[id]` 复用。
<!-- codemode-repl-mcp:end -->
