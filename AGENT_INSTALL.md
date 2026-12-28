# AI Agent Installation Guide (`codemode-repl-mcp`)

> **Audience**: This document is written for **Antigravity (`agy`)** agents installing `codemode-repl-mcp` on behalf of the user. Follow every step in order; do not skip preflight or verification.

---

## 1. Detect Your Environment & Prerequisites

Check these first:
1. **Confirm you are running in Antigravity (`agy`)**: `~/.gemini/config/` exists or the `agy` CLI is available.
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

## 3. Configure Antigravity (Preferred: Idempotent Installer Script)

Ask the user ONLY if ambiguous:
- Whether they want English (`--lang en`) or Chinese (`--lang zh`) prompt rules and hook nudges.
- Whether they want the **PreToolUse enforce hook** enabled (recommended: `--hook`; without it, models frequently fall back to raw shell commands).

Then run the deterministic installer from `$INSTALL_DIR` (it preserves all existing user MCP servers, hooks, and rules):

```bash
# English rules & hook nudges:
node scripts/install.mjs --lang en --hook --check

# Chinese rules & hook nudges:
node scripts/install.mjs --lang zh --hook --check
```

Use `--dry-run` first if the user wants to preview touched files.

---

## 4. What Gets Configured (Manual Reference)

If you or the user prefer manual inspection/editing instead of `scripts/install.mjs`, here are the exact files and formats:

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
             "command": "node \"/ABS/PATH/TO/codemode-repl-mcp/hooks/enforce-repl.mjs\" --server codemode-repl-mcp --lang en",
             "timeout": 10
           }
         ]
       }
     ]
   }
   ```

---

## 5. Post-Install Verification Checklist

Before telling the user you are done, verify:
1. `node scripts/install.mjs --check` prints `[OK]` for all 5 checks (`node >= 24`, `rg`, `fd/fdfind`, `MCP stdio + persistent state`, `enforce-repl hook`).
2. Existing user MCP servers, hooks, and rules were preserved intact.
3. Remind the user to **start a new session / restart Antigravity (`agy`)** — MCP servers and `hooks.json` are loaded at session startup and do not hot-reload inside the current session.

---

## 6. Clean Uninstall

```bash
cd "$INSTALL_DIR"
node scripts/install.mjs --uninstall
```
This removes only `codemode-repl-mcp`'s MCP entry, rule file, and enforce hook entry without touching any other user configuration.
