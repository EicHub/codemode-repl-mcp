# codemode-repl-mcp

[![CI](https://github.com/EicHub/codemode-repl-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/EicHub/codemode-repl-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[English README](./README.md) · [给 AI 的安装手册 (中文)](./AGENT_INSTALL.zh-CN.md) · [AI Agent Install Guide (EN)](./AGENT_INSTALL.md)

一个轻量级持久化 JavaScript REPL MCP 服务，把 **Claude Code 风格的 Code Mode** 带给 **Codex** 与 **Antigravity（`agy`）**。

不再让模型来回发 10–15 轮串行工具调用（`rg` → `read_file` → `read_file` → `edit_file` → shell），而是让模型写一段支持顶层 `await` 的短 JS 代码：在持久化 `node:vm` 工作线程里并行检索、批量读盘、内存过滤/解析、批量改文件，**中间结果留在 JS 内存里不进上下文**，只把精炼结论回传模型。

- **极简依赖**：纯 Node.js ESM（`>=24`），唯一 npm 依赖只有 `acorn`，手写 JSON-RPC 2.0 stdio MCP 服务端。
- **专为 Codex 与 Antigravity（`agy`）打造**：自带按客户端分治的 `.d.ts` 常驻提示词模板（上下文压缩后仍生效）、零依赖独立 `PreToolUse` 强制引导 Hook，以及专门写给 AI 自动执行的安装手册与幂等安装脚本。
- **按客户端适配上下文预算**：Antigravity（`agy`）默认 **9,600 UTF-8 字节**（避开宿主 ~10 KB MCP 转存悬崖），Codex 由安装器自动配置为 **32,000 UTF-8 字节**（对齐 Codex 10,000 token 工具上限）；超限按 70%/30% 头尾截断，完整原文自动存入 `_out[id]` 与临时文件供回读。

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

### 严格复核的端到端 A/B 对照与真实会话遥测

> **口径与诚实声明**：以下所有数字全部直接来自模型底层账单（`transcript_full.jsonl`）、`acorn` AST 语法树解析或磁盘实测 `stat` 字节，**零反事实推算、零削弱对照组**。A/B 对照统一使用同一模型（`agy` / `Gemini Neon Medium`）、完全相同的题面和隔离工作区；**原生组**保留全部原生能力（并发 `read_file`、`edit_file`、`run_command` 含 `rg`/`fd`/内联 `python3`）。结果**按场景单列**（不做跨类型硬加总），并完整保留**负样本对照组**与**修前踩坑记录**。

#### 1. 零路径 / 零函数名 / 零步骤的自主探索开发（贴近真实主会话与子代理）

题面**只给故障现象、业务目标与验收标准**，不预先暴露任何文件路径或符号。`v1` 使用旧版散文提示词（导致 `agy` 把整份源码硬打进 9.6 KB MCP 管道）；`v2` 升级为 `.d.ts` 精确签名 + `agy` 工具分工（已定位源码通读走并行 `read_file`，探索/过滤/聚合/批改走 `repl`）：

| 场景（零路径自主探索） | 分组 | 请求步数 | 缓存读 `cache_read` | 未缓存输入 | 输出 | 峰值上下文（净增量） | 完整工具回传 | 耗时 | REPL（报错 / 截断） |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| **E3：大型真实代码库探索（250+ 文件，8 轮，只读）** | 原生 | 38 | 5,693K | 282.8K | 45.4K | 273.9K (+259.4K) | 753.8 KB | 570s | 0 |
| | REPL `v1` *（分工前）* | 69 | 7,823K *(+37.4%)* | 317.6K | 54.0K | **221.1K (+205.7K, -20.7%)** | **477.8 KB (-36.6%)** | 802s | 61（0 错 / **32 截断**） |
| | **REPL `v2`** *（分工后）* | 45 | 6,222K *(+9.3%)* | 377.4K | 45.4K | **254.4K (+238.7K, -8.0%)** | **673.4 KB (-10.7%)** | **558s (-2.2%)** | 30（1 次 `fd` 正则 / 8 截断） |
| **E1：自主排障 + 跨模块新需求（39 文件 / 20 KB，10 轮）** | 原生 | 29 | 1,272K | 110.4K | 56.6K | 83.2K (+71.4K) | 48.0 KB | 481s | 0 *（14/14 单测通过）* |
| | REPL `v1` | 30 | 1,477K *(+16.1%)* | 114.8K | **54.2K** | 88.2K (+75.5K) | 63.4 KB | 496s | 16（1 次 `fd(null)` / 3 截断，21/21 过） |
| | **REPL `v2`** | 31 | 1,534K *(+20.6%)* | 130.6K | **55.6K** | 88.4K (+75.4K) | 63.1 KB | 519s | 6（**0 错** / 1 截断，14/14 过） |
| **E2：安全与架构自主评审（20 文件 / 192 KB，8 轮）** | 原生 | 14 | 667K | 157.0K | 48.7K | 100.0K (+87.3K) | 124.8 KB | 445s | 0 |
| | REPL `v1` *（分工前）* | 28 | 1,463K *(+119.2%)* | 160.0K | **44.6K** | 103.3K (+89.6K) | 128.1 KB | 479s | 20（0 错 / 6 截断） |
| | **REPL `v2`** *（分工后）* | 16 | 850K *(+27.4%)* | 179.0K | **47.0K** | 100.6K (**+86.6K, -0.7%**) | 127.8 KB | **407s (-8.6%)** | 1（**0 错** / 2 截断） |

#### 2. 大数据排障、批量重构、多资产审计与边界对照组

| 场景 | 分组 | 请求步数 | 缓存读 `cache_read` | 未缓存输入 | 输出 | 峰值上下文（净增量） | 完整工具回传 | 耗时 | 备注 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| **S2：6.8 MB NDJSON 日志与链路排障（8 轮）** | 原生 | 19 | 388.8K | 62.5K | 10.7K | 32.2K (+20.4K) | 28.3 KB | 169s | 原生组 7/8 轮都跑了内联 `python3` |
| | **REPL** | **18** | **348.7K (-10.3%)** | **56.7K (-9.3%)** | **10.1K (-5.1%)** | **30.6K (+18.0K, -11.9%)** | **24.1 KB (-15.0%)** | **166s** | **0 报错**，真值 100% 匹配；2.4 万行一次解析常驻内存 |
| **S3：跨 12 模块批量 API 迁移（6 轮）** | 原生 | 14 | 225.1K | 44.9K | 6.1K | 23.9K (+12.2K) | 15.0 KB | 115s | 全量单测通过 |
| | REPL `v1` | 15 | 224.6K (-0.2%) | 49.8K | **5.2K** | **22.8K (+10.2K)** | **12.1 KB** | 123s | 第 1 轮撞 1 次 `fd` 返回类型报错 |
| | **REPL `v2`** | **14** | **211.5K (-6.0%)** | 47.5K | **5.4K (-11.4%)** | **22.6K (+9.9K, -19.4%)** | **10.8 KB (-28.2%)** | **115s** | **0 报错**，全量单测通过 |
| **真实多资产代码库审计（42 个 SQL 视图 + 文档 + 代码，10 轮）** | 原生 | 28 | 1,585.9K | 119.2K | 19.0K | 87.0K (+59.9K) | — | 282s | T4/T6 触发 18 次原生 `read_file` |
| | **REPL** | **28** | **1,387.5K (-12.5%)** | **104.2K (-12.6%)** | 20.8K | **74.2K (+46.5K, -22.3%)** | — | 283s | **峰值上下文 -14.6%**，1 次报错 |
| **S1：多模块代码库审计（552 KB，8 轮）** | 原生 | 17 | 328.9K | 56.7K | 10.1K | 32.3K (+20.6K) | 33.5 KB | 151s | 原生组 6/8 轮跑内联 `python3 -c` |
| | REPL `v1` | 20 | 419.6K *(+27.6%)* | 66.2K | 13.4K | 34.6K (+22.0K) | 27.7 KB | 201s | 两次 API 误用所在轮占净增缓存读的 **83.2%** |
| | **REPL `v2`** | 19 | 359.2K *(+9.2%)* | 61.1K | 11.8K | **30.5K (+17.8K, -13.5%)** | **19.8 KB (-40.8%)** | 167s | 1 次 `fd(null)` 错（已修）；比 `v1` 少读 **60.4K** |
| **S4：对照组——单文件局部 Bug 修复（2 轮）** | 原生 | 6 | 59.3K | 24.8K | 3.2K | 15.6K (+3.9K) | 2.5 KB | 60s | 基线 |
| | **REPL** | 6 | 62.2K *(+4.9%)* | 25.5K | **2.8K** | 16.1K (+3.5K) | 2.4 KB | **54s** | **0 次调 REPL、0 误拦**；精准分离出 **+914 token** 固定安装开销 |
| **S5：负样本——小仓全量通读（20 文件 / 192 KB，14 轮）** | 原生 | 20 | 1,234.9K | 106.9K | 47.5K | 99.5K (+87.8K) | 126.4 KB | 422s | 原生第 1 轮直接把 20 文件全读进上下文（51K），T2–T10 零工具 |
| | REPL | 30 | 1,612.4K *(+30.6%)* | 124.5K | 48.7K | 107.2K (+94.5K) | 143.7 KB | 486s | 第 1 轮仅 21K（-59%），但后续每轮仍被迫逐个通读全仓 |

#### 3. 真实多小时生产会话行为统计（4 个长会话，`n=540` 次 REPL，AST 实证）

统计自 **4 个真实多小时 `agy` 会话**（`214` 轮用户对话、`1,194` 次模型规划步、`540` 次 REPL 调用，539/540 通过 `acorn` AST 解析）：

| 实测指标（直接计量，零推算） | 数值 | 说明 |
|---|---:|---|
| **单次合并多操作（`≥2` 宿主调用 / `Promise.all` / 循环）** | **66.7%**（`360/540`） | 含 **170** 次 `Promise.all` 并发批处理与 **40** 次含 IO 循环 |
| **显式检索 / 列目录 / 读文件调用** | **55.6%**（`300/540`） | 其中 **186** 次合并 ≥2 个此类操作，**93** 次同次完成检索/列目录+读文件 |
| **严格 AST 数据依赖多跳（`depth ≥ 2`）** | **6.5%**（`35/540`） | 语句 B 真正消费前面已 `await` 的语句 A 绑定变量；最深 **5 跳** |
| **跨轮复用持久化变量** | **61.5%**（`332/540`） | 两个主力长会话中达 **71.4%**（`324/454`） |
| **实文件读盘 → 上下文压缩比** | **6.07×**（`-83.5%`） | **154** 次实路径读盘 eval：磁盘原文 **6,575 KB** → 回传进上下文仅 **1,083 KB** |
| **调用成功率** | **90.6%**（`489/540`） | 补齐直觉 API 后 **92.3%**（`419/454`）；引入 `.d.ts` 后 `v2` 全程 **0/37** JS 返回类型误用 |

#### 4. 适用边界结论：什么时候真省、什么时候不省

- **短中期立竿见影（6–10 轮即净省）**：大日志/JSON 排障与连续追问（`S2`：**缓存读 -10.3%**、**上下文增量 -11.9%**）、多文件批量重构（`S3`：**缓存读 -6.0%**、**上下文增量 -19.4%**、**工具回传 -28.2%**）、多资产代码库交叉审计（**缓存读 -12.5%**、**上下文增量 -22.3%**）。
- **大仓长会话复利收益**：在 250+ 文件的 `E3` 上，REPL 仅 8 轮就把峰值上下文压低 **19.5K–52.8K**（增量 **-8.0% ~ -20.7%**）且更快跑完（558s vs 570s）；8 轮太短尚未摊平多出的 7 次探索步（`v2` 缓存读 +9.3%），但延伸到 30–100+ 轮真实长会话时，每轮少读 20K–53K 上下文会复利省出 **600K–4M+ 缓存读** 并显著推迟有损压缩。
- **不适合硬用（直接走原生工具）**：总代码量 `< 200 KB` 的小仓（`E1`/`E2`/`S5`，原生并发 `read_file` 一两轮就能装完）以及 1–2 轮单文件小改（`S4`：零调用 REPL，仅付 **+914 token** 固定安装开销）。
- **agy 与 Codex 的关键架构差异**：`agy` 对 MCP 单次返回设了 ~10 KB 转存悬崖、但原生 `read_file` 单次放行 46 KB 且可并行——旧提示词让模型把整文件往 `repl` 里硬打，在 `E3` 撞了 32 次截断、把 `E2` 缓存读推高 +119%；加上 `.d.ts` 和 `read_file`/`repl` 分工后，`E3` 当场少读 **1.60M**、`E2` 少读 **613K**。Codex 端工具上限是 **10,000 tokens（~35–40 KB）** 且无独立 `read_file`，因此安装器已为 Codex 自动配置 `CODE_MODE_MAX_OUTPUT_BYTES=32000`。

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
| `CODE_MODE_MAX_OUTPUT_BYTES` | `9600` *（Codex 由安装器设为 `32000`）* | 单次 eval 最大返回 UTF-8 字节数（超限 70/30 截断并存 `_out[id]` 与临时文件） |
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
