#!/usr/bin/env node
// Deterministic, idempotent installer / uninstaller / self-check for
// codemode-repl-mcp targeting Antigravity (agy) and Codex.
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
const MARKER_START = '<!-- codemode-repl-mcp:start -->'
const MARKER_END = '<!-- codemode-repl-mcp:end -->'

function parseArgs(argv) {
  const opts = {
    target: null,
    lang: 'en',
    hook: true,
    server: 'codemode-repl-mcp',
    uninstall: false,
    check: false,
    dryRun: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--target' && argv[i + 1]) opts.target = argv[++i]
    else if (a === '--lang' && argv[i + 1]) opts.lang = argv[++i]
    else if (a === '--server' && argv[i + 1]) opts.server = argv[++i]
    else if (a === '--hook') opts.hook = true
    else if (a === '--no-hook') opts.hook = false
    else if (a === '--uninstall') opts.uninstall = true
    else if (a === '--check') opts.check = true
    else if (a === '--dry-run') opts.dryRun = true
    else if (a === '--help' || a === '-h') {
      console.log(`Usage: node scripts/install.mjs --target <agy|codex|all> [options]

Options:
  --target <agy|codex|all>  Client(s) to configure (required unless --check only)
  --lang <en|zh>            Prompt & hook nudge language (default: en)
  --hook / --no-hook        Install or skip PreToolUse enforce hook (default: --hook)
  --server <name>           MCP server name (default: codemode-repl-mcp)
  --uninstall               Remove codemode-repl-mcp config, prompt, and hook cleanly
  --check                   Run environment, MCP handshake, and hook smoke checks
  --dry-run                 Print planned changes without writing files`)
      process.exit(0)
    } else {
      throw new Error(`Unknown argument: ${a}`)
    }
  }
  if (!['en', 'zh'].includes(opts.lang)) throw new Error('--lang must be en or zh')
  if (!/^[a-zA-Z0-9_-]+$/.test(opts.server)) throw new Error('--server must match ^[a-zA-Z0-9_-]+$')
  if (!opts.check && !['agy', 'codex', 'all'].includes(opts.target)) {
    throw new Error('--target must be agy, codex, or all (or pass --check)')
  }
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

function buildHookCommand(harness, server, lang) {
  const parts = ['node', JSON.stringify(HOOK_PATH), '--harness', harness, '--server', server, '--lang', lang]
  return parts.join(' ')
}

function promptText(harness, lang, server) {
  const suffix = lang === 'zh' ? 'zh-CN' : 'en'
  const file = harness === 'agy'
    ? join(REPO_ROOT, 'prompts', `agy-rule.${suffix}.md`)
    : join(REPO_ROOT, 'prompts', `codex-agents.${suffix}.md`)
  return readFileSync(file, 'utf8').replaceAll('codemode-repl-mcp', server)
}

// --- Antigravity (agy) ---
function installAgy(opts, log) {
  const cfgDir = join(homedir(), '.gemini', 'config')
  const mcpFile = join(cfgDir, 'mcp_config.json')
  const ruleFile = join(cfgDir, 'rules', `${opts.server}.md`)
  const hooksFile = join(cfgDir, 'hooks.json')
  const hookKey = `${opts.server}-enforce`

  // 1. MCP config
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

  mcp.mcpServers[opts.server] = {
    command: 'node',
    args: [CLI_PATH],
    env: { CODE_MODE_HARNESS: 'agy' },
  }
  writeText(mcpFile, JSON.stringify(mcp, null, 2) + '\n', opts.dryRun, log)

  // 2. Global always-on rule
  writeText(ruleFile, promptText('agy', opts.lang, opts.server), opts.dryRun, log)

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
              command: buildHookCommand('agy', opts.server, opts.lang),
              timeout: 10,
            },
          ],
        },
      ],
    }
    writeText(hooksFile, JSON.stringify(hooks, null, 2) + '\n', opts.dryRun, log)
  }
}

// --- Minimal section-aware TOML updater (avoids mangling existing user tables) ---
function upsertTomlSection(raw, sectionHeader, bodyLines) {
  const lines = raw ? raw.split(/\r?\n/) : []
  const target = `[${sectionHeader}]`
  let start = -1
  let end = lines.length
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim()
    if (t === target) {
      start = i
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s*\[/.test(lines[j])) {
          end = j
          break
        }
      }
      break
    }
  }
  const block = [target, ...bodyLines, '']
  if (start >= 0) {
    lines.splice(start, end - start, ...block)
  } else {
    if (lines.length && lines.at(-1).trim() !== '') lines.push('')
    lines.push(...block)
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

function removeTomlSection(raw, sectionHeader) {
  const lines = raw.split(/\r?\n/)
  const target = `[${sectionHeader}]`
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === target) {
      let end = lines.length
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s*\[/.test(lines[j])) {
          end = j
          break
        }
      }
      lines.splice(i, end - i)
      return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
    }
  }
  return raw
}

function ensureTomlFeatureHooksTrue(raw) {
  const lines = raw ? raw.split(/\r?\n/) : []
  let start = -1
  let end = lines.length
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === '[features]') {
      start = i
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s*\[/.test(lines[j])) {
          end = j
          break
        }
      }
      break
    }
  }
  if (start === -1) {
    return upsertTomlSection(raw, 'features', ['hooks = true'])
  }
  for (let i = start + 1; i < end; i++) {
    if (/^\s*hooks\s*=/.test(lines[i])) {
      lines[i] = 'hooks = true'
      return lines.join('\n').trimEnd() + '\n'
    }
  }
  lines.splice(start + 1, 0, 'hooks = true')
  return lines.join('\n').trimEnd() + '\n'
}

function upsertMarkedBlock(existing, block) {
  const clean = block.trim()
  const re = new RegExp(`${MARKER_START}[\\s\\S]*?${MARKER_END}`, 'm')
  if (re.test(existing)) {
    return existing.replace(re, clean).trimEnd() + '\n'
  }
  if (!existing.trim()) return clean + '\n'
  return existing.trimEnd() + '\n\n' + clean + '\n'
}

function removeMarkedBlock(existing) {
  const re = new RegExp(`\\n*${MARKER_START}[\\s\\S]*?${MARKER_END}\\n*`, 'm')
  const updated = existing.replace(re, '\n\n').trim()
  return updated ? updated + '\n' : ''
}

// --- Codex ---
function installCodex(opts, log) {
  const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex')
  const configToml = join(codexHome, 'config.toml')
  const agentsMd = join(codexHome, 'AGENTS.md')
  const hooksFile = join(codexHome, 'hooks.json')
  const section = `mcp_servers.${opts.server}`
  const envSection = `mcp_servers.${opts.server}.env`
  const hookCmd = buildHookCommand('codex', opts.server, opts.lang)

  if (opts.uninstall) {
    if (existsSync(configToml)) {
      let raw = readFileSync(configToml, 'utf8')
      const next = removeTomlSection(removeTomlSection(raw, envSection), section)
      if (next !== raw) writeText(configToml, next, opts.dryRun, log)
    }
    if (existsSync(agentsMd)) {
      const raw = readFileSync(agentsMd, 'utf8')
      const next = removeMarkedBlock(raw)
      if (next !== raw) writeText(agentsMd, next, opts.dryRun, log)
    }
    if (existsSync(hooksFile)) {
      const cfg = readJsonOrEmpty(hooksFile)
      if (Array.isArray(cfg?.hooks?.PreToolUse)) {
        const before = cfg.hooks.PreToolUse.length
        cfg.hooks.PreToolUse = cfg.hooks.PreToolUse.filter(
          entry => !entry?.hooks?.some(h => typeof h.command === 'string' && h.command.includes('enforce-repl.mjs'))
        )
        if (cfg.hooks.PreToolUse.length !== before) {
          writeText(hooksFile, JSON.stringify(cfg, null, 2) + '\n', opts.dryRun, log)
        }
      }
    }
    return
  }

  // 1. config.toml
  let toml = existsSync(configToml) ? readFileSync(configToml, 'utf8') : ''
  toml = upsertTomlSection(toml, section, [
    'command = "node"',
    `args = [${JSON.stringify(CLI_PATH)}]`,
  ])
  toml = upsertTomlSection(toml, envSection, [
    'CODE_MODE_HARNESS = "codex"',
    'CODE_MODE_MAX_OUTPUT_BYTES = "32000"',
  ])
  if (opts.hook) toml = ensureTomlFeatureHooksTrue(toml)
  writeText(configToml, toml, opts.dryRun, log)

  // 2. AGENTS.md marked block
  const existingAgents = existsSync(agentsMd) ? readFileSync(agentsMd, 'utf8') : ''
  const nextAgents = upsertMarkedBlock(existingAgents, promptText('codex', opts.lang, opts.server))
  writeText(agentsMd, nextAgents, opts.dryRun, log)

  // 3. Optional PreToolUse enforce hook
  if (opts.hook) {
    const cfg = readJsonOrEmpty(hooksFile)
    cfg.hooks ??= {}
    cfg.hooks.PreToolUse ??= []
    cfg.hooks.PreToolUse = cfg.hooks.PreToolUse.filter(
      entry => !entry?.hooks?.some(h => typeof h.command === 'string' && h.command.includes('enforce-repl.mjs'))
    )
    cfg.hooks.PreToolUse.push({
      matcher: '^Bash$',
      hooks: [
        {
          type: 'command',
          command: hookCmd,
          timeout: 10,
        },
      ],
    })
    writeText(hooksFile, JSON.stringify(cfg, null, 2) + '\n', opts.dryRun, log)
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

// --- Self-check ---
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

  // Enforce hook smoke (deny rg, allow SHELL_OK=1 rg)
  const denyPayload = JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'rg foo src/' } } })
  const allowPayload = JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'SHELL_OK=1 rg foo src/' } } })
  const hDeny = spawnSync('node', [HOOK_PATH, '--harness', 'agy', '--no-config-check'], { input: denyPayload, encoding: 'utf8' })
  const hAllow = spawnSync('node', [HOOK_PATH, '--harness', 'agy', '--no-config-check'], { input: allowPayload, encoding: 'utf8' })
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
  if (opts.target === 'agy' || opts.target === 'all') installAgy(opts, log)
  if (opts.target === 'codex' || opts.target === 'all') installCodex(opts, log)
  for (const entry of log) console.log(entry)
  if (opts.check) await runCheck()
  if (!opts.uninstall && opts.target && !opts.dryRun) {
    console.log('\nDone. Restart your Codex / Antigravity session for the new MCP server and hooks to take effect.')
  }
}

await main()
