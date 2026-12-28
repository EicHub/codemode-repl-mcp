import { run } from './process.mjs'

function requireValid(ok) {
  if (!ok) throw new Error('Invalid host hook response')
}

const isRecord = obj => obj !== null && typeof obj === 'object' && !Array.isArray(obj)
const isMeaningful = value => typeof value === 'string' && value.trim().length > 0

function parsePre({ exitCode, stderr, stdout }) {
  const denied = 'Host hook denied this operation.'
  if (exitCode === 2) throw new Error(stderr.trim() || denied)
  if (exitCode || stderr.trim())
    throw new Error(`Host hook check failed (exit ${exitCode}) ${stderr}`.trim())
  const reply = stdout.trim() ? JSON.parse(stdout) : {}
  requireValid(isRecord(reply))
  const { hookSpecificOutput: fields = {} } = reply
  requireValid(isRecord(fields))
  const { permissionDecision = 'allow', hookEventName = 'PreToolUse', additionalContext } = fields
  requireValid(hookEventName === 'PreToolUse')
  if (permissionDecision === 'deny' || reply.decision === 'block' || reply.decision === 'deny') {
    const reason = fields.permissionDecisionReason || reply.reason
    throw new Error(isMeaningful(reason) ? reason.trim() : denied)
  }
  const allowed = ['hookEventName', 'permissionDecision', 'permissionDecisionReason', 'additionalContext']
  const allowedTop = ['hookSpecificOutput', 'decision', 'reason']
  requireValid(
    permissionDecision === 'allow' &&
    Object.keys(reply).every(k => allowedTop.includes(k)) &&
    Object.keys(fields).every(k => allowed.includes(k)) &&
    (additionalContext == null || typeof additionalContext === 'string')
  )
  return additionalContext
}

function parsePost({ exitCode, stderr, stdout }) {
  const parts = []
  if (stdout.trim()) {
    const reply = JSON.parse(stdout)
    requireValid(isRecord(reply))
    const { decision, reason, hookSpecificOutput: fields } = reply
    if (decision != null) {
      requireValid(decision === 'block' && isMeaningful(reason))
      parts.push(reason.trim())
    }
    if (fields != null) {
      requireValid(fields.hookEventName === 'PostToolUse' && typeof fields.additionalContext === 'string')
      parts.push(fields.additionalContext)
    }
    requireValid(parts.length > 0)
  }
  if (exitCode || stderr.trim())
    parts.push('Post-edit host hook failed; inspect your hook logs.')
  return parts.filter(Boolean).join('\n')
}

/**
 * Optional external PreToolUse / PostToolUse bridge.
 * Disabled by default. Enable by setting CODE_MODE_HOOK_CMD to an executable
 * command (e.g. "/path/to/my-hook.py" or "node /path/to/hook.mjs").
 * Protocol: writes standard PreToolUse/PostToolUse hook JSON to stdin, parses JSON stdout.
 */
export async function hook(scope, tool, input, cwd = scope.cwd) {
  const cmd = process.env.CODE_MODE_HOOK_CMD?.trim()
  if (!cmd) return

  const after = ['Edit', 'Write'].includes(tool)
  const phase = after ? 'PostToolUse' : 'PreToolUse'
  const harness = process.env.CODE_MODE_HARNESS ?? 'agy'
  const payload = { hook_event_name: phase, tool_name: tool, tool_input: input, cwd, harness }
  const shellBin = process.env.CODE_MODE_SHELL_BIN || '/bin/bash'
  try {
    const result = await run(scope, shellBin, ['-c', cmd], {
      input: JSON.stringify(payload),
      protocol: true,
      timeout: 22000,
      env: { ...process.env, CODE_MODE_MCP_INSIDE: '1', CODE_MODE_HOOK_PHASE: phase, CODE_MODE_HOOK_TOOL: tool },
    })
    const message = after ? parsePost(result) : parsePre(result)
    if (message) scope.notes.push('[Host Hook]\n' + message)
  } catch (error) {
    if (!after) throw new Error(`PreToolUse ${tool}: ${error.message}`)
    scope.notes.push(`[Host Hook]\nPost-edit check failed (file was written): ${error.message}`)
  }
}
