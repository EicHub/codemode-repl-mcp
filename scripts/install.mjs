#!/usr/bin/env node
// Deterministic, idempotent installer / uninstaller / self-check for
// codemode-repl-mcp targeting Antigravity (agy).
// Safe to run by humans or directly by AI agents.

import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CLI_PATH = join(REPO_ROOT, 'src', 'cli.mjs')
const HOOK_PATH = join(REPO_ROOT, 'hooks', 'enforce-repl.mjs')

function parseArgs(argv) {
  const opts = {
    lang: 'en',
    hook: true,
    server: 'codemode-repl-mcp',
    uninstall: false,
    check: false,
    checkOnly: false,
    dryRun: false,
  }
  let hasAction = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--target' && argv[i + 1]) {
      const t = argv[++i]
      if (t !== 'agy') throw new Error('--target only supports agy')
      hasAction = true
    } else if (a === '--lang' && argv[i + 1]) {
      opts.lang = argv[++i]
      hasAction = true
    } else if (a === '--server' && argv[i + 1]) {
      opts.server = argv[++i]
      hasAction = true
    } else if (a === '--hook') {
      opts.hook = true
      hasAction = true
    } else if (a === '--no-hook') {
      opts.hook = false
      hasAction = true
    } else if (a === '--uninstall') {
      opts.uninstall = true
      hasAction = true
    } else if (a === '--check') {
      opts.check = true
    } else if (a === '--dry-run') {
      opts.dryRun = true
      hasAction = true
    } else if (a === '--help' || a === '-h') {
      console.log(`Usage: node scripts/install.mjs [options]

Options:
  --lang <en|zh>      Prompt & hook nudge language (default: en)
  --hook / --no-hook  Install or skip PreToolUse enforce hook (default: --hook)
  --server <name>     MCP server name (default: codemode-repl-mcp)
  --uninstall         Remove codemode-repl-mcp config, rule, and hook cleanly
  --check             Run environment, MCP handshake, and hook smoke checks
  --dry-run           Print planned changes without writing files`)
      process.exit(0)
    } else {
      throw new Error(`Unknown argument: ${a}`)
    }
  }
  if (!['en', 'zh'].includes(opts.lang)) throw new Error('--lang must be en or zh')
  if (!/^[a-zA-Z0-9_-]+$/.test(opts.server)) throw new Error('--server must match ^[a-zA-Z0-9_-]+$')
  opts.checkOnly = opts.check && !hasAction
  return opts
}

function readJsonOrEmpty(file) {
  if (!existsSync(file)) return {}
  const raw = readFileSync(file, 'utf8').trim()
  return raw ? JSON.parse(raw) : {}
}

function writeText(file, content, dryRun, log) {
  if (dryRun) {
    log.push(`[dry-run] write ${file}`)
    return
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content, 'utf8')
  log.push(`wrote ${file}`)
}

function removeFile(file, dryRun, log) {
  if (!existsSync(file)) return
  if (dryRun) {
    log.push(`[dry-run] remove ${file}`)
    return
  }
  unlinkSync(file)
  log.push(`removed ${file}`)
}

function buildHookCommand(server, lang) {
  return ['node', JSON.stringify(HOOK_PATH), '--server', server, '--lang', lang].join(' ')
}

function promptText(lang, server) {
  const suffix = lang === 'zh' ? 'zh-CN' : 'en'
  const file = join(REPO_ROOT, 'prompts', `agy-rule.${suffix}.md`)
  return readFileSync(file, 'utf8').replaceAll('codemode-repl-mcp', server)
}

function installAgy(opts, log) {
  const cfgDir = join(homedir(), '.gemini', 'config')
  const mcpFile = join(cfgDir, 'mcp_config.json')
  const ruleFile = join(cfgDir, 'rules', `${opts.server}.md`)
  const hooksFile = join(cfgDir, 'hooks.json')
  const hookKey = `${opts.server}-enforce`

  const mcp = readJsonOrEmpty(mcpFile)
  mcp.mcpServers ??= {}
  if (opts.uninstall) {
    if (Object.hasOwn(mcp.mcpServers, opts.server)) {
      delete mcp.mcpServers[opts.server]
      writeText(mcpFile, JSON.stringify(mcp, null, 2) + '\n', opts.dryRun, log)
    }
    removeFile(ruleFile, opts.dryRun, log)
    if (existsSync(hooksFile)) {
      const hooks = readJsonOrEmpty(hooksFile)
      if (Object.hasOwn(hooks, hookKey)) {
        delete hooks[hookKey]
        writeText(hooksFile, JSON.stringify(hooks, null, 2) + '\n', opts.dryRun, log)
      }
    }
    return
  }

  // 1. MCP config
  mcp.mcpServers[opts.server] = {
    command: 'node',
    args: [CLI_PATH],
    env: { CODE_MODE_HARNESS: 'agy' },
  }
  writeText(mcpFile, JSON.stringify(mcp, null, 2) + '\n', opts.dryRun, log)

  // 2. Global always-on rule
  writeText(ruleFile, promptText(opts.lang, opts.server), opts.dryRun, log)

  // 3. Optional PreToolUse enforce hook
  if (opts.hook) {
    const hooks = readJsonOrEmpty(hooksFile)
    hooks[hookKey] = {
      enabled: true,
      PreToolUse: [
        {
          matcher: 'run_command',
          hooks: [
            {
              type: 'command',
              command: buildHookCommand(opts.server, opts.lang),
              timeout: 10,
            },
          ],
        },
      ],
    }
    writeText(hooksFile, JSON.stringify(hooks, null, 2) + '\n', opts.dryRun, log)
  } else if (existsSync(hooksFile)) {
    const hooks = readJsonOrEmpty(hooksFile)
    if (Object.hasOwn(hooks, hookKey)) {
      delete hooks[hookKey]
      writeText(hooksFile, JSON.stringify(hooks, null, 2) + '\n', opts.dryRun, log)
    }
  }
}

async function checkMcpHandshake() {
  return new Promise(resolveCheck => {
    const child = spawn('node', [CLI_PATH], { stdio: ['pipe', 'pipe', 'pipe'] })
    const responses = new Map()
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += chunk })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolveCheck({ ok: false, detail: 'timed out waiting for MCP stdio response' })
    }, 15000)

    const send = (id, method, params) =>
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')

    const rl = createInterface({ input: child.stdout })
    rl.on('line', line => {
      try {
        const msg = JSON.parse(line)
        responses.set(msg.id, msg)
        if (msg.id === 1) {
          send(2, 'tools/call', { name: 'repl', arguments: { code: 'const x = 6 * 7; x' } })
        } else if (msg.id === 2) {
          send(3, 'tools/call', { name: 'repl', arguments: { code: 'x + 1' } })
        } else if (msg.id === 3) {
          clearTimeout(timer)
          child.stdin.end()
          const ok =
            responses.get(2)?.result?.content?.[0]?.text?.includes('42') &&
            responses.get(3)?.result?.content?.[0]?.text?.includes('43')
          resolveCheck({ ok: Boolean(ok), detail: ok ? '42 -> 43 persisted' : (stderr || 'unexpected output') })
        }
      } catch (e) {
        clearTimeout(timer)
        child.kill('SIGKILL')
        resolveCheck({ ok: false, detail: String(e) })
      }
    })
    child.once('error', err => {
      clearTimeout(timer)
      resolveCheck({ ok: false, detail: String(err) })
    })
    send(1, 'initialize', { protocolVersion: '2025-03-26' })
  })
}

async function runCheck() {
  const results = []
  const major = Number(process.versions.node.split('.')[0])
  results.push({ name: 'node >= 24', ok: major >= 24, detail: process.version })

  const rgOk = !spawnSync('rg', ['--version'], { stdio: 'ignore' }).error
  results.push({ name: 'ripgrep (rg)', ok: rgOk, detail: rgOk ? 'found on PATH' : 'missing (install ripgrep)' })

  const fdBin = !spawnSync('fd', ['--version'], { stdio: 'ignore' }).error
    ? 'fd'
    : (!spawnSync('fdfind', ['--version'], { stdio: 'ignore' }).error ? 'fdfind' : null)
  results.push({ name: 'fd / fdfind', ok: Boolean(fdBin), detail: fdBin || 'missing (install fd)' })

  const mcpCheck = await checkMcpHandshake()
  results.push({ name: 'MCP stdio + persistent state', ok: mcpCheck.ok, detail: mcpCheck.detail })

  const denyPayload = JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'rg foo src/' } } })
  const allowPayload = JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'SHELL_OK=1 rg foo src/' } } })
  const hDeny = spawnSync('node', [HOOK_PATH, '--no-config-check'], { input: denyPayload, encoding: 'utf8' })
  const hAllow = spawnSync('node', [HOOK_PATH, '--no-config-check'], { input: allowPayload, encoding: 'utf8' })
  const hookOk = hDeny.stdout.includes('"deny"') && hAllow.stdout.trim() === ''
  results.push({ name: 'enforce-repl hook', ok: hookOk, detail: hookOk ? 'deny/SHELL_OK pass' : 'unexpected output' })

  let allOk = true
  for (const r of results) {
    console.log(`${r.ok ? '[OK]  ' : '[FAIL]'} ${r.name}: ${r.detail}`)
    if (!r.ok) allOk = false
  }
  if (!allOk) process.exit(1)
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const log = []
  if (!opts.checkOnly) installAgy(opts, log)
  for (const entry of log) console.log(entry)
  if (opts.check) await runCheck()
  if (!opts.uninstall && !opts.checkOnly && !opts.dryRun) {
    console.log('\nDone. Restart your Antigravity (agy) session for the new MCP server and hooks to take effect.')
  }
}

await main()
