import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const INSTALLER = join(REPO_ROOT, 'scripts', 'install.mjs')

test('installer cleanly installs, updates idempotently, preserves existing config, and uninstalls for agy', () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'code-mode-inst-'))
  try {
    const agyDir = join(fakeHome, '.gemini', 'config')
    mkdirSync(agyDir, { recursive: true })

    // Pre-populate existing user configs that MUST NOT be clobbered
    writeFileSync(join(agyDir, 'mcp_config.json'), JSON.stringify({
      mcpServers: { other: { command: 'echo', args: ['hi'] } },
    }, null, 2))
    writeFileSync(join(agyDir, 'hooks.json'), JSON.stringify({
      'my-existing-hook': { enabled: true, PreToolUse: [] },
    }, null, 2))

    const env = { ...process.env, HOME: fakeHome }

    // 1. Install + run --check
    let res = spawnSync('node', [INSTALLER, '--lang', 'zh', '--hook', '--check'], {
      encoding: 'utf8', env,
    })
    assert.equal(res.status, 0, res.stderr + res.stdout)
    assert.match(res.stdout, /\[OK\]\s+MCP stdio \+ persistent state/)
    assert.match(res.stdout, /\[OK\]\s+enforce-repl hook/)

    const agyMcp = JSON.parse(readFileSync(join(agyDir, 'mcp_config.json'), 'utf8'))
    assert.ok(agyMcp.mcpServers.other, 'preserved other MCP server')
    assert.equal(agyMcp.mcpServers['codemode-repl-mcp'].command, 'node')
    assert.ok(existsSync(join(agyDir, 'rules', 'codemode-repl-mcp.md')))
    assert.match(readFileSync(join(agyDir, 'rules', 'codemode-repl-mcp.md'), 'utf8'), /代码执行优先/)
    const agyHooks = JSON.parse(readFileSync(join(agyDir, 'hooks.json'), 'utf8'))
    assert.ok(agyHooks['my-existing-hook'], 'preserved other agy hook')
    assert.ok(agyHooks['codemode-repl-mcp-enforce'])

    // 2. Idempotent reinstall switching language to en & removing hook with --no-hook
    res = spawnSync('node', [INSTALLER, '--lang', 'en', '--no-hook'], { encoding: 'utf8', env })
    assert.equal(res.status, 0, res.stderr + res.stdout)
    assert.match(readFileSync(join(agyDir, 'rules', 'codemode-repl-mcp.md'), 'utf8'), /Code Mode First/)
    const agyHooksNoHook = JSON.parse(readFileSync(join(agyDir, 'hooks.json'), 'utf8'))
    assert.ok(agyHooksNoHook['my-existing-hook'])
    assert.equal(agyHooksNoHook['codemode-repl-mcp-enforce'], undefined)

    // 3. Re-enable hook, then uninstall cleanly
    res = spawnSync('node', [INSTALLER, '--lang', 'en', '--hook'], { encoding: 'utf8', env })
    assert.equal(res.status, 0, res.stderr + res.stdout)
    res = spawnSync('node', [INSTALLER, '--uninstall'], { encoding: 'utf8', env })
    assert.equal(res.status, 0, res.stderr + res.stdout)

    const agyMcpAfter = JSON.parse(readFileSync(join(agyDir, 'mcp_config.json'), 'utf8'))
    assert.ok(agyMcpAfter.mcpServers.other)
    assert.equal(agyMcpAfter.mcpServers['codemode-repl-mcp'], undefined)
    assert.equal(existsSync(join(agyDir, 'rules', 'codemode-repl-mcp.md')), false)
    const agyHooksAfter = JSON.parse(readFileSync(join(agyDir, 'hooks.json'), 'utf8'))
    assert.ok(agyHooksAfter['my-existing-hook'])
    assert.equal(agyHooksAfter['codemode-repl-mcp-enforce'], undefined)
  } finally {
    rmSync(fakeHome, { recursive: true, force: true })
  }
})
