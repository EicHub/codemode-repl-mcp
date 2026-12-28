---
description: Antigravity (agy) Code Mode 持久 JS REPL 优先规则
---

## 代码执行优先（`codemode-repl-mcp` MCP）

当前会话已挂载 `codemode-repl-mcp` 时，按各工具边界明确分工：
- **走 `codemode-repl-mcp/repl`**（传 `code` 与可选 `description`）：跨多文件检索（`rg`/`fd`）、过滤/聚合、日志与 JSON 解析、定位函数与调用链、提取精简摘要/片段（`< 9.6 KB`）、跨轮复用内存变量、以及批量编辑多个文件。
- **走原生并行 `read_file`**（单次 46 KB，可一轮并发读多文件）：已经定位目标文件且**需要通读完整源码**时直接用 `read_file`。**禁止**在 `repl` 里 `console.log` 整份源码——`repl` 默认 9.6 KB 截断以避开宿主 10 KB 转存，硬打整文件会反复截断并白增往返轮数。若某次 `repl` 超限落盘到 `uncut-<id>.txt` 且确需看全文，直接用 `read_file` 一次读该路径（或在 `repl` 里定向切 `_out[id]`）。
- **走 `run_command`**：构建、测试、长耗时后台进程或单步 `git`（被强制 Hook 拦下且确需原生 shell 时加 `SHELL_OK=1` 前缀）。

内置全局原语（禁用 `require`/`import`，无 `Buffer`，顶层 `const`/`let`/`var` 自动跨轮保留）：
```ts
// 取数组/文本务必链 .lines()/.text()；直接 await 返回结果对象 { text, lines, ok, json() }
rg(pat: string | RegExp, paths?: string | string[], opts?: { glob?, type?, ignoreCase?, smartCase?, fixedStrings?, filesWithMatches?, maxCount?, context?, count?, json?, hidden?, noIgnore?, maxDepth? }): QueryPromise
fd(pat?: string | null, paths?: string | string[], opts?: { extension?, type?, maxDepth?, exclude?, fullPath?, glob?, maxResults?, hidden?, noIgnore? }): QueryPromise
file(p: string): { text(): Promise<string>; lines(): Promise<string[]>; slice(start: number, end?: number): Promise<string>; head(n?: number): Promise<string>; tail(n?: number): Promise<string>; json(): Promise<any>; stat(): Promise<{ size: number; isFile: boolean; isDirectory: boolean }>; exists(): Promise<boolean>; edit(old: string, next: string, opts?: { replaceAll?: boolean }): Promise<number>; write(s: string): Promise<string>; append(s: string): Promise<string> } // slice 为 1 基闭区间字符串
ls(dir?: string, opts?: { hidden?: boolean; fullPath?: boolean; withTypes?: boolean }): Promise<string[] | { name: string; path?: string; isFile: boolean; isDirectory: boolean; isSymbolicLink: boolean }[]> // 布尔属性，非方法
edit(p: string, old: string, next: string, opts?: { replaceAll?: boolean }): Promise<number>; write(p: string, s: string): Promise<string>; pwd(): string; path: PathAPI
$(cmd: string, opts?: { cwd?, timeout?, env?, stdin?, nothrow? }): ShellPromise // 或 $`cmd`；多行 Python 用 $("python3 -").stdin(script)
// 并发与状态：Promise.all(...)、new TextEncoder().encode(s).length、vars()、$_、_out[id]
```
