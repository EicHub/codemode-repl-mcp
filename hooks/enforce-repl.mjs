#!/usr/bin/env node
// Standalone zero-dependency PreToolUse hook for Antigravity (agy) and Codex.
// Nudges the model to use the persistent JS REPL MCP instead of bare shell
// exploration (rg/fd/grep/find/cat/head/tail/sed/awk/jq), inline script one-liners,
// or shell loops. Escape hatch: prefix the command with SHELL_OK=1.

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { commandWords, pipelineHeads } from './shell-lex.mjs'

const EXPLORE_CMDS = new Set([
  'rg', 'fd', 'fdfind', 'grep', 'egrep', 'fgrep', 'find', 'tree', 'wc',
  'cat', 'head', 'tail', 'sed', 'awk', 'gawk', 'mawk', 'nl', 'cut',
  'sort', 'uniq', 'jq', 'yq', 'gron',
])

const GUIDES = {
  en: (server) =>
    `Use ${server}/repl instead of raw shell exploration/loops/inline scripts: `
    + `rg(/pattern/), fd(), file(p).text()/.slice(start,end), Promise.all(...). `
    + `For multi-line Python use $("python3 -").stdin(script). `
    + `If you genuinely need the native shell, prefix the command with SHELL_OK=1.`,
  zh: (server) =>
    `请直接用 ${server}/repl：rg(/.../)、fd()、file(p).text()/.slice(起,止)、Promise.all(...)。`
    + `多行 Python 用 $("python3 -").stdin(script)；确需原生 shell 时给命令加 SHELL_OK=1 前缀。`,
}

function parseCli(argv) {
  const opts = { harness: null, server: 'codemode-repl-mcp', lang: 'en', skipConfigCheck: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--harness' && argv[i + 1]) opts.harness = argv[++i]
    else if (arg === '--server' && argv[i + 1]) opts.server = argv[++i]
    else if (arg === '--lang' && argv[i + 1]) opts.lang = argv[++i]
    else if (arg === '--no-config-check') opts.skipConfigCheck = true
  }
  return opts
}

function isMcpEnabledInAgy(serverName) {
  try {
    const file = join(homedir(), '.gemini', 'config', 'mcp_config.json')
    const cfg = JSON.parse(readFileSync(file, 'utf8'))
    const entry = cfg?.mcpServers?.[serverName]
    return Boolean(entry && typeof entry === 'object' && entry.disabled !== true)
  } catch {
    return false
  }
}

function isMcpEnabledInCodex(serverName) {
  try {
    const base = process.env.CODEX_HOME || join(homedir(), '.codex')
    const raw = readFileSync(join(base, 'config.toml'), 'utf8')
    const lines = raw.split(/\r?\n/)
    let inSection = false
    let found = false
    for (const rawLine of lines) {
      const line = rawLine.replace(/#.*$/, '').trim()
      if (!line) continue
      const header = line.match(/^\[([^\]]+)\]$/)
      if (header) {
        const key = header[1].trim()
        inSection =
          key === `mcp_servers.${serverName}` ||
          key === `mcp_servers."${serverName}"` ||
          key === `mcp_servers.'${serverName}'`
        if (inSection) found = true
        continue
      }
      if (inSection) {
        const kv = line.match(/^enabled\s*=\s*(true|false)\b/)
        if (kv) return kv[1] === 'true'
      }
    }
    return found
  } catch {
    return false
  }
}

export function isInlineScript(name, args) {
  let flags
  if (name === 'python' || name.startsWith('python3')) flags = new Set(['-c', '-'])
  else if (['node', 'bun', 'deno', 'perl', 'ruby'].includes(name)) flags = new Set(['-e', '-p', '--eval', '-'])
  else return false

  for (const arg of args) {
    if (flags.has(arg)) return true
    if (arg === '--' || arg === '-m' || !arg.startsWith('-')) break
  }
  return false
}

export function requiresRepl(script) {
  let inLoop = false
  for (const stage of pipelineHeads(script)) {
    const words = commandWords(stage)
    const prefix = stage.slice(0, stage.length - words.length)
    if (prefix.includes('SHELL_OK=1')) continue
    if (inLoop && prefix.includes('do')) return true
    if (!words.length) continue
    const name = basename(words[0])
    if (name === 'for' || name === 'while' || name === 'until') {
      inLoop = true
      if (words.includes('do')) return true
      continue
    }
    if (inLoop && name === 'do') return true
    if (EXPLORE_CMDS.has(name) || isInlineScript(name, words.slice(1))) return true
  }
  return false
}

export function evaluateHookPayload(payload, opts = {}) {
  const { harness: explicitHarness = null, server = 'codemode-repl-mcp', lang = 'en', skipConfigCheck = false } = opts
  if (!payload || typeof payload !== 'object') return null
  if (process.env.CODE_MODE_MCP_INSIDE === '1') return null

  const harness = explicitHarness || (payload.toolCall ? 'agy' : payload.tool_name ? 'codex' : null)
  if (harness !== 'agy' && harness !== 'codex') return null

  let command = null
  if (harness === 'agy') {
    const tc = payload.toolCall
    if (!tc || tc.name !== 'run_command') return null
    command = tc.args?.CommandLine ?? tc.args?.command ?? null
  } else {
    if (payload.tool_name !== 'Bash') return null
    if (payload.tool_target_is_remote === true) return null
    if (typeof payload.agent_id === 'string' && payload.agent_id) return null
    const raw = payload.tool_input?.command
    if (typeof raw === 'string') command = raw
    else if (Array.isArray(raw) && raw.every(p => typeof p === 'string')) command = raw.join(' ')
  }

  if (typeof command !== 'string' || !command.trim()) return null

  if (!skipConfigCheck) {
    const enabled = harness === 'agy' ? isMcpEnabledInAgy(server) : isMcpEnabledInCodex(server)
    if (!enabled) return null
  }

  let shouldDeny = false
  try {
    shouldDeny = requiresRepl(command)
  } catch {
    return null // Unterminated quotes -> let shell report syntax error
  }
  if (!shouldDeny) return null

  const reason = (GUIDES[lang] ?? GUIDES.en)(server)
  if (harness === 'agy') {
    return { decision: 'deny', reason }
  }
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }
}

function main() {
  const opts = parseCli(process.argv.slice(2))
  let raw = ''
  try {
    raw = readFileSync(0, 'utf8')
  } catch {
    return
  }
  if (!raw.trim()) return
  let payload
  try {
    payload = JSON.parse(raw)
  } catch {
    return
  }
  const decision = evaluateHookPayload(payload, opts)
  if (decision) {
    process.stdout.write(JSON.stringify(decision) + '\n')
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('enforce-repl.mjs')) {
  main()
}
