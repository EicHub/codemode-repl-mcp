import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const INSTALLER = join(REPO_ROOT, 'scripts', 'install.mjs')

test('installer cleanly installs, updates idempotently, preserves existing config, and uninstalls for agy & codex', () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'code-mode-inst-'))
  try {
    const agyDir = join(fakeHome, '.gemini', 'config')
    const codexDir = join(fakeHome, '.codex')
    mkdirSync(agyDir, { recursive: true })
    mkdirSync(codexDir, { recursive: true })

    // Pre-populate existing user configs that MUST NOT be clobbered
    writeFileSync(join(agyDir, 'mcp_config.json'), JSON.stringify({
      mcpServers: { other: { command: 'echo', args: ['hi'] } },
    }, null, 2))
    writeFileSync(join(agyDir, 'hooks.json'), JSON.stringify({
      'my-existing-hook': { enabled: true, PreToolUse: [] },
    }, null, 2))
    writeFileSync(join(codexDir, 'config.toml'), 'model = "gpt-5"\n\n[features]\nmemories = true\n\n[mcp_servers.other]\ncommand = "echo"\n')
    writeFileSync(join(codexDir, 'AGENTS.md'), '# My Custom Rules\n\nKeep this intact.\n')
    writeFileSync(join(codexDir, 'hooks.json'), JSON.stringify({
      hooks: { PreToolUse: [{ matcher: '^Custom$', hooks: [{ type: 'command', command: 'echo custom' }] }] },
    }, null, 2))

    const env = { ...process.env, HOME: fakeHome, CODEX_HOME: codexDir }

    // 1. Install both + run --check
    let res = spawnSync('node', [INSTALLER, '--target', 'all', '--lang', 'zh', '--hook', '--check'], {
      encoding: 'utf8', env,
    })
    assert.equal(res.status, 0, res.stderr + res.stdout)
    assert.match(res.stdout, /\[OK\]\s+MCP stdio \+ persistent state/)
    assert.match(res.stdout, /\[OK\]\s+enforce-repl hook/)

    // Verify agy files
    const agyMcp = JSON.parse(readFileSync(join(agyDir, 'mcp_config.json'), 'utf8'))
    assert.ok(agyMcp.mcpServers.other, 'preserved other MCP server')
    assert.equal(agyMcp.mcpServers['codemode-repl-mcp'].command, 'node')
    assert.ok(existsSync(join(agyDir, 'rules', 'codemode-repl-mcp.md')))
    assert.match(readFileSync(join(agyDir, 'rules', 'codemode-repl-mcp.md'), 'utf8'), /代码执行优先/)
    const agyHooks = JSON.parse(readFileSync(join(agyDir, 'hooks.json'), 'utf8'))
    assert.ok(agyHooks['my-existing-hook'], 'preserved other agy hook')
    assert.ok(agyHooks['codemode-repl-mcp-enforce'])

    // Verify codex files
    const toml = readFileSync(join(codexDir, 'config.toml'), 'utf8')
    assert.match(toml, /model = "gpt-5"/)
    assert.match(toml, /memories = true/)
    assert.match(toml, /hooks = true/)
    assert.match(toml, /\[mcp_servers\.other\]/)
    assert.match(toml, /\[mcp_servers\.codemode-repl-mcp\]/)
    assert.match(toml, /CODE_MODE_MAX_OUTPUT_BYTES = "32000"/)
    const agents = readFileSync(join(codexDir, 'AGENTS.md'), 'utf8')
    assert.match(agents, /Keep this intact\./)
    assert.match(agents, /<!-- codemode-repl-mcp:start -->/)
    const codexHooks = JSON.parse(readFileSync(join(codexDir, 'hooks.json'), 'utf8'))
    assert.equal(codexHooks.hooks.PreToolUse.length, 2)

    // 2. Idempotent reinstall (switching language to en should not duplicate blocks or hooks)
    res = spawnSync('node', [INSTALLER, '--target', 'all', '--lang', 'en', '--hook'], { encoding: 'utf8', env })
    assert.equal(res.status, 0, res.stderr + res.stdout)
    const agents2 = readFileSync(join(codexDir, 'AGENTS.md'), 'utf8')
    assert.equal((agents2.match(/<!-- codemode-repl-mcp:start -->/g) || []).length, 1)
    assert.match(agents2, /Code Mode First/)
    const codexHooks2 = JSON.parse(readFileSync(join(codexDir, 'hooks.json'), 'utf8'))
    assert.equal(codexHooks2.hooks.PreToolUse.length, 2)

    // 3. Uninstall cleanly removes only codemode-repl-mcp entries
    res = spawnSync('node', [INSTALLER, '--target', 'all', '--uninstall'], { encoding: 'utf8', env })
    assert.equal(res.status, 0, res.stderr + res.stdout)

    const agyMcpAfter = JSON.parse(readFileSync(join(agyDir, 'mcp_config.json'), 'utf8'))
    assert.ok(agyMcpAfter.mcpServers.other)
    assert.equal(agyMcpAfter.mcpServers['codemode-repl-mcp'], undefined)
    assert.equal(existsSync(join(agyDir, 'rules', 'codemode-repl-mcp.md')), false)
    const agyHooksAfter = JSON.parse(readFileSync(join(agyDir, 'hooks.json'), 'utf8'))
    assert.ok(agyHooksAfter['my-existing-hook'])
    assert.equal(agyHooksAfter['codemode-repl-mcp-enforce'], undefined)

    const tomlAfter = readFileSync(join(codexDir, 'config.toml'), 'utf8')
    assert.match(tomlAfter, /\[mcp_servers\.other\]/)
    assert.doesNotMatch(tomlAfter, /\[mcp_servers\.codemode-repl-mcp/)
    const agentsAfter = readFileSync(join(codexDir, 'AGENTS.md'), 'utf8')
    assert.match(agentsAfter, /Keep this intact\./)
    assert.doesNotMatch(agentsAfter, /codemode-repl-mcp:start/)
    const codexHooksAfter = JSON.parse(readFileSync(join(codexDir, 'hooks.json'), 'utf8'))
    assert.equal(codexHooksAfter.hooks.PreToolUse.length, 1)
    assert.equal(codexHooksAfter.hooks.PreToolUse[0].matcher, '^Custom$')
  } finally {
    rmSync(fakeHome, { recursive: true, force: true })
  }
})
