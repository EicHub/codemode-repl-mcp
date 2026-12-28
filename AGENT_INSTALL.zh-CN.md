# 给 AI Agent 的安装手册（`codemode-repl-mcp`）

> **适用对象**：本文档专门写给 **Codex** 和 **Antigravity（`agy`）**，当你帮用户安装 `codemode-repl-mcp` 时，请严格按以下步骤执行，不要跳过前置检查和冒烟验证。

---

## 1. 检测当前环境与前置依赖

1. **判断自己所在客户端**：
   - **Antigravity（`agy`）**：存在 `~/.gemini/config/` 或可用 `agy` 命令。
   - **Codex（`codex`）**：存在 `$CODEX_HOME` / `~/.codex/` 或可用 `codex` 命令。
   - 若用户要求两端都装，使用 `--target all`。
2. **核对系统依赖**：
   ```bash
   node -v          # 必须 >= 24.0.0
   rg --version     # rg() 依赖 ripgrep
   fd --version || fdfind --version   # fd() 依赖 fd（Ubuntu/Debian 自动兼容 fdfind）
   ```
   - 若 Node `< 24`，停下询问用户希望用哪种方式升级（如 `nvm` / `fnm` / Homebrew）。
   - 若缺少 `rg` 或 `fd`，告知用户并给出系统安装命令（macOS：`brew install ripgrep fd`；Ubuntu/Debian：`sudo apt install ripgrep fd-find`）。

---

## 2. 克隆仓库并运行测试

选一个长期保留的目录（用户未指定时默认 `~/.local/share/codemode-repl-mcp`；如果已在克隆好的目录内，直接用该目录绝对路径）：

```bash
INSTALL_DIR="${INSTALL_DIR:-$HOME/.local/share/codemode-repl-mcp}"
# 若尚未克隆：
git clone https://github.com/EicHub/codemode-repl-mcp.git "$INSTALL_DIR"
cd "$INSTALL_DIR"
npm install
npm test
```

务必确认 `npm test` 全部通过后，再改动用户配置。

---

## 3. 执行幂等安装（推荐）

仅在用户未明确表达偏好时确认两件事：
- 提示词与 Hook 引导语用中文（`--lang zh`）还是英文（`--lang en`）；
- 是否启用 **PreToolUse 强制引导 Hook**（强烈推荐 `--hook`，否则模型会因训练惯性频繁滑回原生 shell；随时可用 `SHELL_OK=1` 放行单条命令）。

在 `$INSTALL_DIR` 内执行安装脚本（结构化读写 JSON/TOML，保留用户原有 MCP、Hook 与规则）：

```bash
# Antigravity (agy)：
node scripts/install.mjs --target agy --lang zh --hook --check

# Codex：
node scripts/install.mjs --target codex --lang zh --hook --check

# 两端同装：
node scripts/install.mjs --target all --lang zh --hook --check
```

若用户想先看变更清单再写入，可先加 `--dry-run`。

---

## 4. 实际改动的配置文件（手动核对参考）

如果用户希望你逐个文件手动编辑，以下是精确落点：

### A. Antigravity（`agy`）

1. **MCP 配置**（`~/.gemini/config/mcp_config.json`）：在 `mcpServers` 下新增（保留其余服务）：
   ```json
   "codemode-repl-mcp": {
     "command": "node",
     "args": ["/ABS/PATH/TO/codemode-repl-mcp/src/cli.mjs"],
     "env": {
       "CODE_MODE_HARNESS": "agy"
     }
   }
   ```
2. **全局常驻规则**（`~/.gemini/config/rules/codemode-repl-mcp.md`）：
   将 `prompts/agy-rule.zh-CN.md`（或 `.en.md`）写入该独立文件——压缩后依然生效，且不覆盖用户原有 `GEMINI.md` / `AGENTS.md`。
3. **可选强制 Hook**（`~/.gemini/config/hooks.json`）：新增顶层具名 Hook 键 `"codemode-repl-mcp-enforce"`（保留其他键）：
   ```json
   "codemode-repl-mcp-enforce": {
     "enabled": true,
     "PreToolUse": [
       {
         "matcher": "run_command",
         "hooks": [
           {
             "type": "command",
             "command": "node \"/ABS/PATH/TO/codemode-repl-mcp/hooks/enforce-repl.mjs\" --harness agy --server codemode-repl-mcp --lang zh",
             "timeout": 10
           }
         ]
       }
     ]
   }
   ```

### B. Codex（`codex`）

若环境变量 `CODEX_HOME` 已设置则以其为准，否则默认 `~/.codex`。

1. **MCP 配置**（`~/.codex/config.toml`）：
   ```toml
   [mcp_servers.codemode-repl-mcp]
   command = "node"
   args = ["/ABS/PATH/TO/codemode-repl-mcp/src/cli.mjs"]

   [mcp_servers.codemode-repl-mcp.env]
   CODE_MODE_HARNESS = "codex"
   ```
   若启用 Hook，同时确保 `[features]` 下有 `hooks = true`。
2. **全局常驻提示词**（`~/.codex/AGENTS.md`）：
   追加 `prompts/codex-agents.zh-CN.md`（或 `.en.md`），内容自带 `<!-- codemode-repl-mcp:start --> ... <!-- codemode-repl-mcp:end -->` 标记，重复安装只替换该区块。
3. **可选强制 Hook**（`~/.codex/hooks.json`）：
   合并进 `hooks.PreToolUse` 数组（保留原有项）：
   ```json
   {
     "matcher": "^Bash$",
     "hooks": [
       {
         "type": "command",
         "command": "node \"/ABS/PATH/TO/codemode-repl-mcp/hooks/enforce-repl.mjs\" --harness codex --server codemode-repl-mcp --lang zh",
         "timeout": 10
       }
     ]
   }
   ```

---

## 5. 安装后必跑自检

向用户回报完成前，必须核对：
1. `node scripts/install.mjs --check` 全部 5 项打印 `[OK]`（`node >= 24`、`rg`、`fd/fdfind`、`MCP stdio + persistent state`、`enforce-repl hook`）。
2. 确认用户原有 MCP 服务、Hook 与规则完好无损。
3. 明确提醒用户：**请重启或新开 Codex / Antigravity 会话**——MCP 服务与 `hooks.json` 在会话启动时加载，当前会话不会热重载。

---

## 6. 干净卸载

```bash
cd "$INSTALL_DIR"
node scripts/install.mjs --target all --uninstall
```
仅移除 `codemode-repl-mcp` 自己的 MCP 配置、独立规则文件 / 标记区块和强制 Hook 项，不触碰用户其他配置。
