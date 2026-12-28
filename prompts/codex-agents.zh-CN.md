<!-- codemode-repl-mcp:start -->
## 代码执行优先（`codemode-repl-mcp` MCP）

当 `codemode-repl-mcp` 已配置时，将 `mcp__codemode-repl-mcp__repl`（传 `code` 与可选 `description`）作为代码检索、文件读取与过滤、日志/JSON 解析、跨轮变量复用与多文件批量修改的统一主力工具（Codex 端默认 32 KB 输出预算；把中间数据留在 JS 变量里，只打印精简结论避免灌满上下文）。局部单文件多块 diff 仍可用 `apply_patch`，构建、测试、长耗时命令与单步 `git` 用原生终端（被强制 Hook 拦下且确需原生 shell 时加 `SHELL_OK=1` 前缀）。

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
<!-- codemode-repl-mcp:end -->
