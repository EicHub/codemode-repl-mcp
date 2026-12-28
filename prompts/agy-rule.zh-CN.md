---
description: Antigravity (agy) Code Mode 持久 JS REPL 优先规则
---

## 代码执行优先（`codemode-repl-mcp` MCP）

**硬指标：最大化单次 `repl` 多步合并，把模型请求步数压到最少。** 高上下文下每多走 1 步都要重读整段历史（`100K–250K` token），务必把一次探索、交叉核对或多文件重构压进 **1–2 步**，不要拆成 4–6 步碎调用：

- **单次 `repl` 跑完多跳链路**：**禁止**第 1 步只跑 `rg`/`fd` 拿路径或行号、第 2 步再切片/读文件。在**同一次** `repl` 里把「检索（`fd` / `rg().matches()`）→ 并行切片读取（`Promise.all(hits.map(h => file(h.file).slice(...)))`）→ JS 内存过滤/去重/聚合 → 打印精简结论（`< 8.5 KB`，0 截断）」一步做完。
- **批量改多文件 + 跑测试合进 1 次 `repl`**：同类改动涉及 `≥ 3` 个文件时，把批量读盘、替换（`Promise.all(files.map(p => file(p).edit(...)))`）和跑测试（`` await $`...` ``）合并到 **1 次 `repl`** 完成，不要分多轮发 10–30 个 `edit_file`。
- **零踩点步 + 同步并发 `read_file`**：**禁止**单独花 1 步只查文件大小或行数。已明确需要通读整份源码时直接并行调原生 `read_file`（单次 46 KB；勿在 `repl` 里 `console.log` 整份源码）；如果同时还要跨仓检索，**在同一轮里并行发出 `read_file` + `repl`**。
- **原生 `run_command`**：仅用于长耗时构建/后台进程或单步 `git`（被强制 Hook 拦下且确需原生 shell 时加 `SHELL_OK=1` 前缀）。若 `repl` 输出意外超限落盘到 `uncut-<id>.txt`，用 `read_file` 一次读该路径或定向切 `_out[id]`。

内置全局原语（禁用 `require`/`import`，无 `Buffer`，顶层 `const`/`let`/`var` 自动跨轮保留）：
```ts
// 单步多跳范式：const hits = await rg(pat, 'src').matches(); await Promise.all(hits.slice(0,8).map(h => file(h.file).slice(Math.max(1, h.line-5), h.line+25)))
rg(pat: string | RegExp, paths?: string | string[], opts?: { glob?, type?, ignoreCase?, smartCase?, fixedStrings?, filesWithMatches?, maxCount?, context?, count?, json?, hidden?, noIgnore?, maxDepth? }): QueryPromise // .matches() -> Promise<{file,line,text}[]>, .lines(), .text(), .json()
fd(pat?: string | null, paths?: string | string[], opts?: { extension?, type?, maxDepth?, exclude?, fullPath?, glob?, maxResults?, hidden?, noIgnore? }): QueryPromise // pat 默认正则（匹配 *.py 用 { extension: 'py' } 或 { glob: true }）
file(p: string): { text(): Promise<string>; lines(): Promise<string[]>; slice(start: number, end?: number): Promise<string>; head(n?: number): Promise<string>; tail(n?: number): Promise<string>; json(): Promise<any>; stat(): Promise<{ size: number; isFile: boolean; isDirectory: boolean }>; exists(): Promise<boolean>; edit(old: string, next: string, opts?: { replaceAll?: boolean }): Promise<number>; write(s: string): Promise<string>; append(s: string): Promise<string> } // slice 为 1 基闭区间字符串
ls(dir?: string, opts?: { hidden?: boolean; fullPath?: boolean; withTypes?: boolean }): Promise<string[] | { name: string; path?: string; isFile: boolean; isDirectory: boolean; isSymbolicLink: boolean }[]> // 布尔属性，非方法
edit(p: string, old: string, next: string, opts?: { replaceAll?: boolean }): Promise<number>; write(p: string, s: string): Promise<string>; pwd(): string; path: PathAPI
$(cmd: string, opts?: { cwd?, timeout?, env?, stdin?, nothrow? }): ShellPromise // 或 $`cmd`；多行 Python 用 $("python3 -").stdin(script)
// 并发与状态：Promise.all(...)、new TextEncoder().encode(s).length、vars()、$_、_out[id]
```
