import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { evaluateHookPayload, requiresRepl } from '../hooks/enforce-repl.mjs'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HOOK_PATH = join(REPO_ROOT, 'hooks', 'enforce-repl.mjs')

test('requiresRepl blocks exploration, inline scripts, and loops; allows normal commands & SHELL_OK=1', () => {
  for (const cmd of [
    'rg foo src/',
    'fd -e mjs',
    'fdfind test',
    'grep -rn TODO .',
    'find . -name "*.js"',
    'cat package.json',
    'head -n 20 README.md',
    'sed -n "1,20p" file.txt',
    'jq .version package.json',
    'python3 -c "print(1)"',
    'python3 - <<EOF\nprint(1)\nEOF',
    'node -e "console.log(1)"',
    'for f in *.js; do echo "$f"; done',
    'while read -r line; do echo "$line"; done < list.txt',
    'git status && rg foo src/',
  ]) {
    assert.equal(requiresRepl(cmd), true, `expected block for: ${cmd}`)
  }

  for (const cmd of [
    'git status',
    'git log --oneline -n 10 | head -n 5',
    'npm test',
    'pnpm build',
    'cargo check --workspace',
    'python3 scripts/migrate.py -c prod',
    'node scripts/install.mjs --check',
    'SHELL_OK=1 rg foo src/',
    'SHELL_OK=1 python3 -c "print(1)"',
    'git commit -m "fix: rg and for loop handling"',
    'git commit -F - <<EOF\nrg foo\nfor x in a; do echo $x; done\nEOF',
  ]) {
    assert.equal(requiresRepl(cmd), false, `expected allow for: ${cmd}`)
  }
})

test('evaluateHookPayload handles Antigravity (agy) PreToolUse payloads cleanly', () => {
  const enDeny = evaluateHookPayload(
    { toolCall: { name: 'run_command', args: { CommandLine: 'rg hello src/' } } },
    { skipConfigCheck: true, lang: 'en' },
  )
  assert.equal(enDeny.decision, 'deny')
  assert.match(enDeny.reason, /codemode-repl-mcp\/repl/)

  const zhDeny = evaluateHookPayload(
    { toolCall: { name: 'run_command', args: { CommandLine: 'find . -name "*.ts"' } } },
    { skipConfigCheck: true, lang: 'zh' },
  )
  assert.equal(zhDeny.decision, 'deny')
  assert.match(zhDeny.reason, /SHELL_OK=1/)

  // Non-shell tool bypass
  assert.equal(
    evaluateHookPayload(
      { toolCall: { name: 'read_file', args: { Path: '/tmp/a' } } },
      { skipConfigCheck: true },
    ),
    null,
  )

  // Missing or empty command bypass
  assert.equal(
    evaluateHookPayload(
      { toolCall: { name: 'run_command', args: { CommandLine: '   ' } } },
      { skipConfigCheck: true },
    ),
    null,
  )
})

test('CLI hook respects agy mcp_config.json enabled/disabled state and CODE_MODE_MCP_INSIDE=1', () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'code-mode-hook-home-'))
  try {
    const agyCfgDir = join(fakeHome, '.gemini', 'config')
    mkdirSync(agyCfgDir, { recursive: true })

    const agyPayload = JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'rg foo .' } } })

    // 1. Not configured -> silently allow (empty stdout)
    let res = spawnSync('node', [HOOK_PATH], {
      input: agyPayload, encoding: 'utf8', env: { ...process.env, HOME: fakeHome },
    })
    assert.equal(res.status, 0)
    assert.equal(res.stdout.trim(), '')

    // 2. Configured & disabled -> silently allow
    writeFileSync(join(agyCfgDir, 'mcp_config.json'), JSON.stringify({
      mcpServers: { 'codemode-repl-mcp': { command: 'node', args: ['/x'], disabled: true } },
    }))
    res = spawnSync('node', [HOOK_PATH], {
      input: agyPayload, encoding: 'utf8', env: { ...process.env, HOME: fakeHome },
    })
    assert.equal(res.stdout.trim(), '')

    // 3. Configured & enabled -> deny
    writeFileSync(join(agyCfgDir, 'mcp_config.json'), JSON.stringify({
      mcpServers: { 'codemode-repl-mcp': { command: 'node', args: ['/x'] } },
    }))
    res = spawnSync('node', [HOOK_PATH], {
      input: agyPayload, encoding: 'utf8', env: { ...process.env, HOME: fakeHome },
    })
    assert.equal(res.status, 0)
    assert.equal(JSON.parse(res.stdout).decision, 'deny')

    // 4. Inside REPL -> bypass
    res = spawnSync('node', [HOOK_PATH], {
      input: agyPayload, encoding: 'utf8', env: { ...process.env, HOME: fakeHome, CODE_MODE_MCP_INSIDE: '1' },
    })
    assert.equal(res.stdout.trim(), '')
  } finally {
    rmSync(fakeHome, { recursive: true, force: true })
  }
})
