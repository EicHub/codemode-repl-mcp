---
description: Antigravity (agy) Code Mode 持久 JS REPL 优先规则
---

## 代码执行优先（`codemode-repl-mcp` MCP）

当前会话已挂载 `codemode-repl-mcp` 时，多步检索、批量读文件、大输出过滤/解析与批量编辑直接调用 `codemode-repl-mcp/repl`（传 `code` 与可选 `description`），把中间结果留在 JS 变量里只打印结论摘要，避免原文灌满上下文。长耗时后台任务、构建、测试或单步 `git` 命令仍用 `run_command`（如被强制 Hook 拦下且确需原生 shell，给命令加 `SHELL_OK=1` 前缀）。

内置全局原语（禁用 `require`/`import`，无 `Buffer`）：
- 检索：`rg(/正则/, 路径?, {glob, type, ignoreCase, fixedStrings, filesWithMatches, maxCount, context})`、`fd(pat?, 路径?, {extension, type, maxDepth})`（路径放第 2 参或 `opts.path`/`paths`），支持 `.lines()`、`.text()`、`.json()`、`.catch()`、`.finally()`。
- 文件：`file(p).text()/.lines()/.slice(起, 止)/.head(n)/.tail(n)/.json()/.stat()/.exists()/.edit(old, new)/.write(text)/.append(text)`（行号 1 基闭区间），`edit(p, old, new, {replaceAll})`、`write(p, text)`、`ls(dir, {hidden, fullPath, withTypes})`、`path`、`pwd()`。
- 命令与标准库：`` $`cmd` `` 或 `$(cmd, {cwd, timeout, env, stdin, nothrow})`，多行 Python 用 `$("python3 -").stdin(script)`；并行用 `Promise.all`；UTF-8 字节数用 `new TextEncoder().encode(s).length`。
- 跨轮持久化：顶层 `const`/`let`/`var` 自动跨轮保留，配合 `vars()`、`$_`、`_out[id]` 复用，不重复读盘。
