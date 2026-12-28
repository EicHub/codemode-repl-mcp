# codemode-repl-mcp

[![CI](https://github.com/EicHub/codemode-repl-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/EicHub/codemode-repl-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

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

### 真实长会话实测数据（450 次生产调用，零专项训练）

统计自 **6 个真实多小时开发会话**（Antigravity `agy` / Gemini，模型未经任何专项微调，已剔除合成测试与基准脚本）：

| 指标 | 6 个真实会话汇总（`n=450`） | 会话 A（`n=194`，多仓业务项目） | 会话 B（`n=181`，研发工具仓） | 说明 |
|---|---:|---:|---:|---|
| **单次 eval 合并 ≥ 2 个操作** | **65.6%**（295） | 51%（98） | **87%**（157） | 平均 **2.83** 个操作/次（会话 B 达 **3.71**），最高单次 **18** 个 |
| **单次 eval 合并 ≥ 4 个操作** | **30.2%**（136） | — | — | 近三分之一调用直接顶掉 4–18 轮传统交互 |
| **多跳依赖链（`depth ≥ 2`）** | **52.9%**（238） | 35%（67） | **75%**（135） | 第 2 步直接消费第 1 步输出（传统并行 tool call 做不到） |
| **单次内 `Promise.all` 并发** | **29.1%**（131） | **44%**（86） | 18%（32） | 无需等模型下一轮思考，单次 eval 内直接并发跑多路 IO/命令 |
| **内存过滤 / 解析 / 聚合** | **57.1%**（257） | 41%（79） | **71%**（128） | 中间原文留在 JS 内存，只打印精炼摘要进上下文 |
| **跨轮复用持久化变量** | **66.9%**（301） | 53%（100） | **82%**（148） | 顶层 `const`/`let` 自动留存，后续直接切片复用、不重复读盘 |
| **补齐自然写法后的成功率** | **93.5%**（`333/356`） | 93.3% | 93.9% | 补齐直觉 API 前为 86.2%；剩余报错大半为 `ENOENT`/非零退出码，真正 JS/漏 `await` 错 **< 3%** |

**真实会话中的典型压缩案例：**
- **18 步链式编排 → 1 轮（仅返回 660 字符）**：一次 eval 内顺序关闭前置节点 → 创建 2 个父项并解析返回 ID → 按 ID 批量建 4 个子项 → 并发派发启动，只往上下文回传 660 字符回执。
- **13 个脚本头部巡检 → 1 轮**：一次 eval 里用 `for` 循环遍历 13 个脚本文件、每个只截前 50 行汇总输出，把 13+ 轮 `read_file` 压成 1 轮。
- **高替换率与缓存稳定**：会话 A 全程调用 `repl` **194 次**，同期原生 `read_file`/`edit_file`/`run_command` 合计仅 **29 次**；247–319 步超长会话缓存命中率保持 **96.6%–97.1%**，正常输出中位数 **3.5K 字符**（p90 **9.3K**，被 9,600 字节硬预算稳稳兜住）。
- **两个实测经验**：① 长会话里 `PreToolUse` 强制 Hook 单会话拦回 **13–30 次** 惯性原生命令——只靠提示词确实容易滑回；② 模型几乎不显式调元命令（`vars()`/`$_`/`_out` 仅用 4/450 次），但 **66.9%** 的调用自然复用了顶层持久变量——顺着模型直觉设计 API 远比让它背文档有效。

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
