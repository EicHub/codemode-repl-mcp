# AI Agent Installation Guide (`codemode-repl-mcp`)

> **Audience**: This document is written for **Codex** and **Antigravity (`agy`)** agents installing `codemode-repl-mcp` on behalf of the user. Follow every step in order; do not skip preflight or verification.

---

## 1. Detect Your Environment & Prerequisites

Check these first:
1. **Which harness am I running in?**
   - **Antigravity (`agy`)**: `~/.gemini/config/` exists or `agy` CLI is available.
   - **Codex (`codex`)**: `$CODEX_HOME` or `~/.codex/` exists or `codex` CLI is available.
   - If the user asked for both, use `--target all`.
2. **Check dependencies**:
   ```bash
   node -v          # Must be >= 24.0.0
   rg --version     # ripgrep required for rg()
   fd --version || fdfind --version   # fd required for fd()
   ```
   - If Node `< 24`, stop and ask the user how they prefer to upgrade Node (e.g. `nvm`, `fnm`, Homebrew).
   - If `rg` or `fd` is missing, inform the user and offer the OS install command (`brew install ripgrep fd` on macOS, `sudo apt install ripgrep fd-find` on Ubuntu/Debian).

---

## 2. Clone & Install Dependencies

Choose a clean permanent location (default `~/.local/share/codemode-repl-mcp` if the user didn't specify a directory; if already inside a cloned repo, use that directory's absolute path):

```bash
INSTALL_DIR="${INSTALL_DIR:-$HOME/.local/share/codemode-repl-mcp}"
# If not already cloned:
git clone https://github.com/EicHub/codemode-repl-mcp.git "$INSTALL_DIR"
cd "$INSTALL_DIR"
npm install
npm test
```

Ensure `npm test` passes completely before modifying any user config.

---

## 3. Configure Client (Preferred: Idempotent Installer Script)

Ask the user ONLY if ambiguous:
- Whether they want English (`--lang en`) or Chinese (`--lang zh`) prompt rules and hook nudges.
- Whether they want the **PreToolUse enforce hook** enabled (recommended: `--hook`; without it, models frequently fall back to raw shell commands).

Then run the deterministic installer from `$INSTALL_DIR` (it parses JSON/TOML structurally and preserves all existing user MCP servers, hooks, and rules):

```bash
# Antigravity (agy):
node scripts/install.mjs --target agy --lang en --hook --check

# Codex:
node scripts/install.mjs --target codex --lang en --hook --check

# Both (use --lang zh for Chinese):
node scripts/install.mjs --target all --lang en --hook --check
```

Use `--dry-run` first if the user wants to preview touched files.

---

## 4. What Gets Configured (Manual Reference)

If you or the user prefer manual inspection/editing instead of `scripts/install.mjs`, here are the exact files and formats:

### A. Antigravity (`agy`)

1. **MCP Server** (`~/.gemini/config/mcp_config.json`):
   Add under `"mcpServers"` (do not remove existing servers):
   ```json
   "codemode-repl-mcp": {
     "command": "node",
     "args": ["/ABS/PATH/TO/codemode-repl-mcp/src/cli.mjs"],
     "env": {
       "CODE_MODE_HARNESS": "agy"
     }
   }
   ```
2. **Global Resident Rule** (`~/.gemini/config/rules/codemode-repl-mcp.md`):
   Copy `prompts/agy-rule.en.md` (or `prompts/agy-rule.zh-CN.md`) directly into `~/.gemini/config/rules/codemode-repl-mcp.md`. Because it is a standalone rule file, it survives compaction and never touches the user's `GEMINI.md` / `AGENTS.md`.
3. **Optional PreToolUse Enforce Hook** (`~/.gemini/config/hooks.json`):
   Add a top-level named hook key (preserving all existing hook keys):
   ```json
   "codemode-repl-mcp-enforce": {
     "enabled": true,
     "PreToolUse": [
       {
         "matcher": "run_command",
         "hooks": [
           {
             "type": "command",
             "command": "node \"/ABS/PATH/TO/codemode-repl-mcp/hooks/enforce-repl.mjs\" --harness agy --server codemode-repl-mcp --lang en",
             "timeout": 10
           }
         ]
       }
     ]
   }
   ```

### B. Codex (`codex`)

Respect `$CODEX_HOME` if set; otherwise use `~/.codex`.

1. **MCP Server** (`~/.codex/config.toml`):
   ```toml
   [mcp_servers.codemode-repl-mcp]
   command = "node"
   args = ["/ABS/PATH/TO/codemode-repl-mcp/src/cli.mjs"]

   [mcp_servers.codemode-repl-mcp.env]
   CODE_MODE_HARNESS = "codex"
   ```
   If enabling hooks, also ensure under `[features]`:
   ```toml
   [features]
   hooks = true
   ```
2. **Global Resident Prompt** (`~/.codex/AGENTS.md`):
   Append the contents of `prompts/codex-agents.en.md` (or `prompts/codex-agents.zh-CN.md`). It is wrapped in `<!-- codemode-repl-mcp:start --> ... <!-- codemode-repl-mcp:end -->` markers so future updates replace only that block.
3. **Optional PreToolUse Enforce Hook** (`~/.codex/hooks.json`):
   Merge into `hooks.PreToolUse` (preserving existing entries):
   ```json
   {
     "matcher": "^Bash$",
     "hooks": [
       {
         "type": "command",
         "command": "node \"/ABS/PATH/TO/codemode-repl-mcp/hooks/enforce-repl.mjs\" --harness codex --server codemode-repl-mcp --lang en",
         "timeout": 10
       }
     ]
   }
   ```

---

## 5. Post-Install Verification Checklist

Before telling the user you are done, verify:
1. `node scripts/install.mjs --check` prints `[OK]` for all 5 checks (`node >= 24`, `rg`, `fd/fdfind`, `MCP stdio + persistent state`, `enforce-repl hook`).
2. Existing user MCP servers, hooks, and rules were preserved intact.
3. Remind the user to **start a new session / restart Codex or Antigravity** — MCP servers and `hooks.json` are loaded at session startup and do not hot-reload inside the current session.

---

## 6. Clean Uninstall

```bash
cd "$INSTALL_DIR"
node scripts/install.mjs --target all --uninstall
```
This removes only `codemode-repl-mcp`'s MCP entry, rule file / marked `AGENTS.md` block, and enforce hook entry without touching any other user configuration.
