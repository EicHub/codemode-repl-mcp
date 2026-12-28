# codemode-repl-mcp

[![CI](https://github.com/EicHub/codemode-repl-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/EicHub/codemode-repl-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[English README](./README.md) · [给 AI 的安装手册 (中文)](./AGENT_INSTALL.zh-CN.md) · [AI Agent Install Guide (EN)](./AGENT_INSTALL.md)

一个轻量级持久化 JavaScript REPL MCP 服务，把 **Claude Code / Codex 风格的 Code Mode** 带给 **Antigravity（`agy`）**。

> **为什么只面向 Antigravity（`agy`）？** Claude Code 与新版 Codex（`gpt-5.6+` / `gpt-6.*`，默认 `code_mode_only`）都已经官方原生内置 Code Mode（`REPL` / V8 `exec`）；而 Antigravity（`agy`）目前仍是传统工具循环。因此本仓库专注为 `agy` 补齐 Code Mode 能力——提供 `.d.ts` 全局常驻规则、零依赖 `PreToolUse` 强制引导 Hook，以及专门给 AI 自动执行的幂等安装器。

不再让模型来回发 10–15 轮串行工具调用（`rg` → `read_file` → `read_file` → `edit_file` → shell），而是让模型写一段支持顶层 `await` 的短 JS 代码：在持久化 `node:vm` 工作线程里并行检索、批量读盘、内存过滤/解析、批量改文件，**中间结果留在 JS 内存里不进上下文**，只把精炼结论回传模型。

- **极简依赖**：纯 Node.js ESM（`>=24`），唯一 npm 依赖只有 `acorn`，手写 JSON-RPC 2.0 stdio MCP 服务端。
- **专为 Antigravity（`agy`）打磨**：自带 `.d.ts` 精确签名常驻规则（上下文压缩后仍生效）、`read_file`/`repl` 清晰分工与零依赖独立 `PreToolUse` 强制引导 Hook。
- **受控上下文预算**：默认单次上限 **9,600 UTF-8 字节**（稳妥避开 `agy` 宿主 ~10 KB MCP 转存悬崖）；超限按 70%/30% 头尾截断，完整原文自动存入 `_out[id]` 与临时文件（`uncut-<id>.txt`）供回读。

---

## 让你的 AI 自己装（推荐）

不需要手改任何 JSON 或 Hook。在 **Antigravity（`agy`）** 里直接粘贴这一句话：

> 请阅读 `https://github.com/EicHub/codemode-repl-mcp` 里的 `AGENT_INSTALL.zh-CN.md`，帮我把 `codemode-repl-mcp` 安装到当前 Antigravity 环境（包含 MCP 服务、全局常驻规则和强制引导 Hook，使用中文 `--lang zh`），装完跑通自检后告诉我何时重启会话。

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

---

## 与原生 Claude Code / Codex 的实现差异（宿主限制说明）

由于本工具以第三方 MCP 形式运行在 Antigravity（`agy`）内部，当前有三条宿主侧限制决定了它的形态与 Claude Code、新版 Codex 的官方原生 Code Mode 有所不同：

1. **~10 KB MCP 转存悬崖 vs 原生并行 `read_file`（46 KB）**：`agy` 会把超过 ~10 KB 的 MCP 返回自动转存到磁盘并迫使模型再多花一轮回读，而原生 `read_file` 单次放行 46 KB 且支持单轮并发读多文件。因此本工具将默认返回上限压在 **9,600 UTF-8 字节**，并在规则里明确分工：检索、过滤、聚合、日志/JSON 解析与多文件批改走 `repl`，已定位源码的全文通读走原生并行 `read_file`。
2. **外层原生工具无法收起**：Claude Code 与新版 Codex（`code_mode_only`）可以把外层工具收进统一的 JS 编排入口；`agy` 挂载 MCP 后外层原生工具仍全部暴露，一方面每轮带来 **+914 token** 的固定规则与工具定义开销，另一方面需要配合 `PreToolUse` 强制 Hook 对抗模型对原生 shell 的训练惯性。
3. **缺少原生 `tools.*` 宿主桥接与双输出通道**：原生 Code Mode 能在 VM 内直接调用宿主工具并把上下文输出（`log()` / `text()`）与调试输出分离；基于 MCP 协议的当前形态则通过内置 `rg`/`fd`/`file`/`$` 原语与单一受限文本返回实现等价编排。

如果后续 Antigravity（`agy`）放开 ~10 KB 的 MCP 返回上限，或原生支持统一的 Code Mode 工具入口，同一套工作流在步数、耗时与缓存读上的收益还会进一步放大。

---

## 严格复核的端到端 A/B 对照与真实会话遥测

> **口径声明**：以下所有数字全部直接来自模型底层账单（`transcript_full.jsonl`）、`acorn` AST 语法树解析或磁盘实测 `stat` 字节，**零反事实推算、零削弱对照组**。A/B 对照统一使用同一模型（`agy` / `Gemini Neon Medium`）、完全相同的题面和隔离工作区；**原生组**保留全部原生能力（并发 `read_file`、`edit_file`、`run_command` 含 `rg`/`fd`/内联 `python3`）。结果**按场景单列**（不做跨类型硬加总），并完整保留中性对照组与负样本。

### 1. 零路径 / 零函数名 / 零步骤的自主探索开发（贴近真实主会话与子代理）

题面**只给故障现象、业务目标与验收标准**，不预先暴露任何文件路径或符号：

| 场景（零路径自主探索） | 分组 | 请求步数 | 缓存读 `cache_read` | 未缓存输入 | 输出 | 峰值上下文（净增量） | 完整工具回传 | 耗时 | REPL（报错 / 截断） |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| **E3：大型真实代码库探索（250+ 文件，8 轮，只读）** | 原生 | 38 | 5,693K | 282.8K | 45.4K | 273.9K (+259.4K) | 753.8 KB | 570s | 0 |
| | **codemode-repl-mcp** | **31 (-18.4%)** | **3,478K (-38.9%)** | **198.8K (-29.7%)** | 46.5K | **192.0K (+176.0K, -32.2%)** | **440.9 KB (-41.5%)** | **495s (-13.3%)** | 21（**0 错** / 12 截断，71 次 `.matches()`） |
| **E1：自主排障 + 跨模块新需求（39 文件 / 20 KB，10 轮）** | 原生 | 29 | 1,272K | 110.4K | 56.6K | 83.2K (+71.4K) | 48.0 KB | 481s | 0 *（14/14 过，漏改 1 处）* |
| | **codemode-repl-mcp** | **23 (-20.7%)** | **1,091K (-14.2%)** | **106.0K (-4.0%)** | **55.8K** | 89.0K (+75.7K) | 61.2 KB | **470s (-2.2%)** | 8（**0 错** / 2 截断，**15/15 过，0 漏改**） |
| **E2：安全与架构自主评审——小仓（20 文件 / 192 KB，8 轮）** | 原生 | 14 | 667K | 157.0K | 48.7K | 100.0K (+87.3K) | 124.8 KB | 445s | 0 *（直接并行通读 20 文件）* |
| | **codemode-repl-mcp** | 15 | 811K *(+21.5%)* | 159.2K | 53.8K | 106.7K (+92.4K) | **124.5 KB (-0.2%)** | 453s | 1（**0 错** / 2 截断，20 次原生读） |

### 2. 大数据排障、批量重构、多资产审计与边界对照组

| 场景 | 分组 | 请求步数 | 缓存读 `cache_read` | 未缓存输入 | 输出 | 峰值上下文（净增量） | 完整工具回传 | 耗时 | 备注 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| **S2：6.8 MB NDJSON 日志与链路排障（8 轮）** | 原生 | 19 | 388.8K | 62.5K | 10.7K | 32.2K (+20.4K) | 28.3 KB | 169s | 原生组 7/8 轮都跑了内联 `python3` |
| | **codemode-repl-mcp** | **18** | **348.7K (-10.3%)** | **56.7K (-9.3%)** | **10.1K (-5.1%)** | **30.6K (+18.0K, -11.9%)** | **24.1 KB (-15.0%)** | **166s** | **0 报错**，真值 100% 匹配；2.4 万行一次解析常驻内存 |
| **S3：跨 12 模块批量 API 迁移（6 轮）** | 原生 | 14 | 225.1K | 44.9K | 6.1K | 23.9K (+12.2K) | 15.0 KB | 115s | 全量单测通过 |
| | **codemode-repl-mcp** | **14** | **211.5K (-6.0%)** | 47.5K | **5.4K (-11.4%)** | **22.6K (+9.9K, -19.4%)** | **10.8 KB (-28.2%)** | **115s** | **0 报错**，全量单测通过 |
| **真实多资产代码库审计（42 个 SQL 视图 + 文档 + 代码，10 轮）** | 原生 | 28 | 1,585.9K | 119.2K | 19.0K | 87.0K (+59.9K) | — | 282s | T4/T6 触发 18 次原生 `read_file` |
| | **codemode-repl-mcp** | **28** | **1,387.5K (-12.5%)** | **104.2K (-12.6%)** | 20.8K | **74.2K (+46.5K, -22.3%)** | — | 283s | **峰值上下文 -14.6%**，1 次报错 |
| **S1：多模块代码库审计（552 KB，8 轮）** | 原生 | 17 | 328.9K | 56.7K | 10.1K | 32.3K (+20.6K) | 33.5 KB | 151s | 原生组 6/8 轮跑内联 `python3 -c` |
| | **codemode-repl-mcp** | **15 (-11.8%)** | 348.3K *(+5.9%)* | **56.3K (-0.7%)** | 13.2K | 37.2K (+24.0K) | **32.6 KB (-2.6%)** | 166s | **0 报错**，真值 100% 匹配，请求步数少于原生 |
| **S4：对照组——单文件局部 Bug 修复（2 轮）** | 原生 | 6 | 59.3K | 24.8K | 3.2K | 15.6K (+3.9K) | 2.5 KB | 60s | 基线 |
| | **codemode-repl-mcp** | 6 | 62.2K *(+4.9%)* | 25.5K | **2.8K** | 16.1K (+3.5K) | 2.4 KB | **54s** | **0 次调 REPL、0 误拦**；精准分离出 **+914 token** 固定安装开销 |
| **S5：负样本——小仓全量通读（20 文件 / 192 KB，14 轮）** | 原生 | 20 | 1,234.9K | 106.9K | 47.5K | 99.5K (+87.8K) | 126.4 KB | 422s | 原生第 1 轮直接把 20 文件全读进上下文（51K），T2–T10 零工具 |
| | **codemode-repl-mcp** | 30 | 1,612.4K *(+30.6%)* | 124.5K | 48.7K | 107.2K (+94.5K) | 143.7 KB | 486s | 第 1 轮仅 21K（-59%），但后续每轮仍被迫逐个通读全仓 |

### 3. 真实多小时生产会话行为统计（4 个 `agy` 长会话，`n=540` 次 REPL，AST 实证）

统计自 **4 个真实多小时 `agy` 会话**（`214` 轮用户对话、`1,194` 次模型规划步、`540` 次 REPL 调用，539/540 通过 `acorn` AST 解析）：

| 实测指标（直接计量，零推算） | 数值 | 说明 |
|---|---:|---|
| **单次合并多操作（`≥2` 宿主调用 / `Promise.all` / 循环）** | **66.7%**（`360/540`） | 含 **170** 次 `Promise.all` 并发批处理与 **40** 次含 IO 循环 |
| **显式检索 / 列目录 / 读文件调用** | **55.6%**（`300/540`） | 其中 **186** 次合并 ≥2 个此类操作，**93** 次同次完成检索/列目录+读文件 |
| **严格 AST 数据依赖多跳（`depth ≥ 2`）** | **6.5%**（`35/540`） | 语句 B 真正消费前面已 `await` 的语句 A 绑定变量；最深 **5 跳** |
| **跨轮复用持久化变量** | **61.5%**（`332/540`） | 两个最长主会话中达 **71.4%**（`324/454`） |
| **实文件读盘 → 上下文压缩比** | **6.07×**（`-83.5%`） | **154** 次实路径读盘 eval：磁盘原文 **6,575 KB** → 回传进上下文仅 **1,083 KB** |
| **调用成功率** | **90.6%**（`489/540`） | 配合 `.d.ts` 声明，对照实测中 JS 返回类型误用为 **0/37** |

### 4. 适用边界结论：什么时候真省、什么时候不省

- **大仓探索与跨模块改造全面反超**：在 250+ 文件的 `E3`（8 轮）上，通过 `rg().matches() → file().slice()` 一步完成多跳，**8 轮每轮都省**——总计少走 **18.4% 步数**（31 vs 38）、缓存读 **-38.9%**（**少读 222 万 token**）、未缓存输入 **-29.7%**、峰值上下文净增量 **-32.2%**（少背 83.4K）、完整工具回传 **-41.5%**、耗时 **-13.3%**，0 报错。在 `E1`（自主排障 + 跨模块新需求）上，把批量修改与跑测试全收进 `repl`，少走 **20.7% 步数**、缓存读 **-14.2%**，且靠全仓扫描抓出了原生漏改的 1 处硬编码（**15/15** 单测全绿 vs 原生 14/14）。
- **大数据排障、批量重构与多资产审计稳定净省**：大日志排障（`S2`：**缓存读 -10.3%**、**上下文增量 -11.9%**）、跨 12 模块批量重构（`S3`：**缓存读 -6.0%**、**上下文增量 -19.4%**、**工具回传 -28.2%**）、42 个视图多资产审计（**缓存读 -12.5%**、**上下文增量 -22.3%**）。
- **不适合硬用（直接走原生工具）**：总代码量 `< 200 KB` 且需全量通读的小仓（`E2`/`S5`，原生并发 `read_file` 一两轮就能装完）以及 1–2 轮单文件小改（`S4`：零调用 REPL，仅付 **+914 token** 固定安装开销）。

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

# 安装到 Antigravity (agy)：MCP + 全局常驻规则 + PreToolUse 强制 Hook（英文版去掉 --lang zh）
node scripts/install.mjs --lang zh --hook --check
```

安装完成后，**重启 Antigravity（`agy`）会话**即可生效。

### 一键卸载

```bash
node scripts/install.mjs --uninstall
```

---

## 为什么强烈建议装上 `PreToolUse` 强制 Hook？

模型在预训练里对原生 shell（`rg`、`grep`、`find`、`cat`、`sed`、`python3 -c`、`for ... do`）形成了极强的肌肉记忆。实测中，**只写提示词不加 Hook，长会话里模型还是会频繁滑回原生终端**。

`hooks/enforce-repl.mjs` 是专门面向 **Antigravity（`agy`）** 的零依赖独立 Node.js Hook：
- **拦截并引导**：拦住裸检索命令（`rg`、`fd`、`grep`、`find`、`cat`、`head`、`tail`、`sed`、`awk`、`wc`、`tree`、`jq`、`yq`）、shell 循环（`for`/`while`/`until`）和单行内联脚本（`python3 -c`、`node -e` 等），提示模型改用 `codemode-repl-mcp/repl`。
- **放行正常命令**：构建、测试、`git`、包管理、以及带 **`SHELL_OK=1`** 前缀的任意命令直接放行（逃生口）。
- **安全自动退让**：REPL 内部 `$` 触发的命令（`CODE_MODE_MCP_INSIDE=1`），或用户在 `~/.gemini/config/mcp_config.json` 里禁用/卸载本服务时，Hook 自动静音放行，绝不锁死终端。

---

## 内置原语速查

暴露 2 个 MCP 工具：
- `repl({ code, description?, cwd?, timeout_ms? })`：支持顶层 `await`、`return`、顶层 `const`/`let`/`var`/`function`/`class` 自动跨轮持久化。默认超时 60000ms（范围 1000–300000）。
- `repl_reset({})`：清空变量与 `_out` 缓存。

所有原语直接作为全局可用（**禁用 `require`/`import`，无 Node `Buffer`**）：

| 原语 | 用法 |
|---|---|
| `rg(pattern, paths?, opts?)` | 调 `ripgrep`。支持 `/正则/ig` 或字符串，路径可传第 2 参或 `opts.path`/`paths`。选项：`glob`、`type`、`typeNot`、`ignoreCase`、`smartCase`、`fixedStrings`、`filesWithMatches`、`maxCount`、`context`、`count`、`json`、`lineNumber`、`noFilename`、`hidden`、`noIgnore`、`maxDepth`、`timeout`、`cwd`。支持 `.matches()`（走 `rg --json` 返回 `{file,line,text}[]`）、`.lines()`、`.text()`、`.json()`、`.nothrow()`、`.catch()`、`.finally()`。 |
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
| `CODE_MODE_HARNESS` | `agy` | 透传给外部 Hook 的客户端标识 |

---

## 架构与边界

- `src/mcp.mjs`：串行 JSON-RPC 2.0 stdio MCP 服务端，支持 `notifications/cancelled` 取消。
- `src/runtime.mjs` + `src/worker.mjs`：在独立 `node:worker_threads` 中运行禁用动态代码生成的 `node:vm`，所有宿主 IO 走字符串帧桥接，宿主 Promise/Error 原型不泄漏进 VM。
- `src/transform.mjs`：用 `acorn` 解析 AST，把顶层声明改写到持久上下文并自动返回尾部表达式。
- `src/process.mjs`：子进程独立进程组（`setsid`），超时或取消时 `SIGTERM` → 120ms → `SIGKILL` 清理整个子进程树。
- **信任边界**：面向**受信任的本地开发会话**（与本地 Antigravity 同等权限）。`node:vm` 用于防意外宿主污染和超时重置，不替代 OS 级强沙箱。

## 开源协议

[MIT](./LICENSE)
