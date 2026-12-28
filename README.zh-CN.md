# codemode-repl-mcp

[English README](./README.md) · [给 AI 的安装手册 (中文)](./AGENT_INSTALL.zh-CN.md) · [AI Agent Install Guide (EN)](./AGENT_INSTALL.md)

一个轻量级持久化 JavaScript REPL MCP 服务，把 **Claude Code 风格的 Code Mode** 带给 **Codex** 与 **Antigravity（`agy`）**。

不再让模型来回发 10–15 轮串行工具调用（`rg` → `read_file` → `read_file` → `edit_file` → shell），而是让模型写一段支持顶层 `await` 的短 JS 代码：在持久化 `node:vm` 工作线程里并行检索、批量读盘、内存过滤/解析、批量改文件，**中间结果留在 JS 内存里不进上下文**，只把精炼结论回传模型。

- **极简依赖**：纯 Node.js ESM（`>=24`），唯一 npm 依赖只有 `acorn`，手写 JSON-RPC 2.0 stdio MCP 服务端。
- **专为 Codex 与 Antigravity（`agy`）打造**：自带常驻提示词模板（上下文压缩后仍生效）、零依赖独立 `PreToolUse` 强制引导 Hook，以及专门写给 AI 自动执行的安装手册与幂等安装脚本。
- **上下文硬预算**：默认每次返回上限 **9,600 UTF-8 字节**，超限按 70%/30% 头尾截断，完整原文自动存入 `_out[id]` 与临时文件供按需切片回读。

---

## 让你的 AI 自己装（推荐）

不需要手改任何 JSON / TOML 或 Hook。把仓库地址发给 **Codex** 或 **Antigravity（`agy`）**，直接粘贴这一句话：

> 请阅读 `https://github.com/EicHub/codemode-repl-mcp` 里的 `AGENT_INSTALL.zh-CN.md`，帮我把 `codemode-repl-mcp` 安装到当前客户端（包含 MCP 服务、全局常驻提示词和强制引导 Hook，使用中文 `--lang zh`），装完跑通自检后告诉我何时重启会话。

- 专门写给 AI 读的完整安装/卸载/冒烟手册：[`AGENT_INSTALL.zh-CN.md`](./AGENT_INSTALL.zh-CN.md) / [`AGENT_INSTALL.md`](./AGENT_INSTALL.md)

---

## 为什么值得用 Code Mode？

传统工具调用每做一步都要付双份代价：多等一轮 LLM 往返延迟，而且中间搜出来的几百行原文会永久塞进历史上下文，后面每一轮都要反复重读。

用 `codemode-repl-mcp` 后，1 轮就能做完多步依赖链：

```js
// 1 次模型调用替代 15+ 轮传统工具往返：
const files = await rg(/DEPRECATED_API/, 'src', { filesWithMatches: true }).lines()
const contents = await Promise.all(files.map(p => file(p).text()))
const summary = files.map((p, i) => ({
  file: p,
  hits: contents[i].split('\n').filter(l => l.includes('DEPRECATED_API')).length,
}))
console.log(summary)
```

在多仓库真实长会话实测中（`agy` 真实调用 450+ 次，模型未经任何专项训练）：
- **65.6%** 的单次 eval 合并了 **2 个以上操作**（最高单次 **18 个操作**）；
- **52.9%** 跑出了**前后有数据依赖的多跳链路**（第 2 步直接消费第 1 步返回值，这是传统并行 tool call 做不到的）；
- **57.1%** 在 JS 内存里完成了过滤/解析/聚合，原始大输出未污染上下文；
- **66.9%** 跨轮直接复用了前几轮留在内存里的顶层变量，无需重复读盘；
- 补齐自然 JS 写法后，真实成功率达 **93.5%**（剩余报错大半是正常文件路径不存在或 shell 非零退出码）。

---

## 手动快速安装

### 前置依赖
- **Node.js `>= 24`**
- **`ripgrep`（`rg`）** 与 **`fd`**（Debian/Ubuntu 下自动兼容 `fdfind`）
- **Bash**（`/bin/bash`，或通过 `CODE_MODE_SHELL_BIN` 指定）

### 安装命令

```bash
git clone https://github.com/EicHub/codemode-repl-mcp.git codemode-repl-mcp
cd codemode-repl-mcp
npm install
npm test

# 安装到 Antigravity (agy)：MCP + 全局常驻规则 + PreToolUse 强制 Hook
node scripts/install.mjs --target agy --lang zh --hook --check

# 安装到 Codex：config.toml + AGENTS.md 区块 + hooks.json + features.hooks=true
node scripts/install.mjs --target codex --lang zh --hook --check

# 同时安装到两端
node scripts/install.mjs --target all --lang zh --hook --check
```

安装完成后，**重启 Codex / Antigravity 会话**即可生效。

### 一键卸载

```bash
node scripts/install.mjs --target all --uninstall
```

---

## 为什么强烈建议装上 `PreToolUse` 强制 Hook？

模型在预训练里对原生 shell（`rg`、`grep`、`find`、`cat`、`sed`、`python3 -c`、`for ... do`）形成了极强的肌肉记忆。实测中，**只写提示词不加 Hook，长会话里模型还是会频繁滑回原生终端**。

`hooks/enforce-repl.mjs` 是专门面向 **Antigravity（`agy`）** 和 **Codex** 的零依赖独立 Node.js Hook：
- **拦截并引导**：拦住裸检索命令（`rg`、`fd`、`grep`、`find`、`cat`、`head`、`tail`、`sed`、`awk`、`wc`、`tree`、`jq`、`yq`）、shell 循环（`for`/`while`/`until`）和单行内联脚本（`python3 -c`、`node -e` 等），提示模型改用 `codemode-repl-mcp/repl`。
- **放行正常命令**：构建、测试、`git`、包管理、以及带 **`SHELL_OK=1`** 前缀的任意命令直接放行（逃生口）。
- **安全自动退让**：REPL 内部 `$` 触发的命令（`CODE_MODE_MCP_INSIDE=1`）、子代理（`agent_id`）、远端命令，或用户把 `codemode-repl-mcp` 禁用/卸载时，Hook 自动静音放行，绝不锁死终端。

---

## 内置原语速查

暴露 2 个 MCP 工具：
- `repl({ code, description?, cwd?, timeout_ms? })`：支持顶层 `await`、`return`、顶层 `const`/`let`/`var`/`function`/`class` 自动跨轮持久化。默认超时 60000ms（范围 1000–300000）。
- `repl_reset({})`：清空变量与 `_out` 缓存。

所有原语直接作为全局可用（**禁用 `require`/`import`，无 Node `Buffer`**）：

| 原语 | 用法 |
|---|---|
| `rg(pattern, paths?, opts?)` | 调 `ripgrep`。支持 `/正则/ig` 或字符串，路径可传第 2 参或 `opts.path`/`paths`。选项：`glob`、`type`、`typeNot`、`ignoreCase`、`smartCase`、`fixedStrings`、`filesWithMatches`、`maxCount`、`context`、`count`、`json`、`lineNumber`、`noFilename`、`hidden`、`noIgnore`、`maxDepth`、`timeout`、`cwd`。支持 `.lines()`、`.text()`、`.json()`、`.nothrow()`、`.catch()`、`.finally()`。 |
| `fd(pattern?, paths?, opts?)` | 调 `fd`/`fdfind`。选项：`extension`、`type`、`maxDepth`、`minDepth`、`exclude`、`fullPath`、`glob`、`maxResults`、`hidden`、`noIgnore`、`ignoreCase`、`caseSensitive`、`absolutePath`、`follow`、`timeout`、`cwd`。结果接口与 `rg` 一致。 |
| `file(path)` | `.text()` / `.read()`、`.lines()`、`.json()`、`.head(n=20)`、`.tail(n=20)`、`.slice(起, 止?)`（1 基闭区间）、`.bytes()`（Uint8Array，上限 16 MiB）、`.stat()`、`.exists()`、`.write(s)`、`.append(s)`、`.edit(old, new, {replaceAll?})`。同路径并发写带路径锁串行化。 |
| `edit(p, old, new, opts?)` / `write(p, s)` | 顶层简写；`edit` 默认要求恰好命中 1 处，`{ replaceAll: true }` 替换全部。 |
| `ls(dir='.', opts?)` / `pwd()` / `path` | 列目录（`hidden`、`fullPath`、`withTypes`）、当前目录、纯 VM POSIX `path`。 |
| `` $`cmd` `` / `$(cmd, opts?)` | 模板标签自动对插值做单引号转义（数组展开为多参数）；函数形式原样交 Bash。支持 `.stdin(text)`、`.cwd(dir)`、`.env(obj)`、`.timeout(ms)`、`.nothrow()`、`.quiet()`、`.text()`、`.lines()`、`.json()`、`.stderr()`、`.combined()`。多行 Python 推荐 `$("python3 -").stdin(script)`。 |
| 状态与输出 | 首行附 `[eval #N · 12ms · vars: a(42), b(3K)]`；`vars()` 查看全量变量摘要，`$_` / `_last` 取上次返回值，`_out[id]` 取超限截断的完整正文。 |
| 标准库全局 | `console` / `log`、`TextEncoder`、`TextDecoder`、`btoa`、`atob`、`URLSearchParams`、`structuredClone`、`performance.now()`、`queueMicrotask`、`sleep(ms)`。字节数用 `new TextEncoder().encode(s).length`。 |

---

## 环境变量与可选外部 Hook 桥接

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `CODE_MODE_MAX_OUTPUT_BYTES` | `9600` | 单次 eval 最大返回 UTF-8 字节数（超限 70/30 截断并存 `_out[id]` 与临时文件） |
| `CODE_MODE_MAX_CMD_BYTES` | `16777216`（16 MiB） | 单条子命令 stdout+stderr 合计缓冲上限 |
| `CODE_MODE_SCRATCH_DIR` | `<os.tmpdir()>/codemode-repl-mcp` | 超限全文 `uncut-<id>.txt` 落盘目录（权限 0700/0600） |
| `CODE_MODE_RG_BIN` | 自动探测 `rg` | 指定 `ripgrep` 路径 |
| `CODE_MODE_FD_BIN` | 自动探测 `fd`/`fdfind` | 指定 `fd` 路径 |
| `CODE_MODE_SHELL_BIN` | `/bin/bash` | 指定 `$` 使用的 shell |
| `CODE_MODE_HOOK_CMD` | *（默认关闭）* | 可选外部安全检查/审计 Hook 命令（按标准 JSON stdin/stdout 协议，在 REPL 内 `Bash`/`Read` 前和 `Edit`/`Write` 后触发） |
| `CODE_MODE_HARNESS` | `agy` | 透传给外部 Hook 的客户端标识（`agy` 或 `codex`） |

---

## 架构与边界

- `src/mcp.mjs`：串行 JSON-RPC 2.0 stdio MCP 服务端，支持 `notifications/cancelled` 取消。
- `src/runtime.mjs` + `src/worker.mjs`：在独立 `node:worker_threads` 中运行禁用动态代码生成的 `node:vm`，所有宿主 IO 走字符串帧桥接，宿主 Promise/Error 原型不泄漏进 VM。
- `src/transform.mjs`：用 `acorn` 解析 AST，把顶层声明改写到持久上下文并自动返回尾部表达式。
- `src/process.mjs`：子进程独立进程组（`setsid`），超时或取消时 `SIGTERM` → 120ms → `SIGKILL` 清理整个子进程树。
- **信任边界**：面向**受信任的本地开发会话**（与本地 Codex / Antigravity 同等权限）。`node:vm` 用于防意外宿主污染和超时重置，不替代 OS 级强沙箱。

## 开源协议

[MIT](./LICENSE)
