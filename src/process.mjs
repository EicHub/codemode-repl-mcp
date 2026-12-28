import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { resolve } from 'node:path'

function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal)
    return true
  } catch (error) {
    if (error.code === 'ESRCH') return false
    throw error
  }
}

async function stop(pid) {
  if (signalGroup(pid, 'SIGTERM')) {
    await delay(120)
    signalGroup(pid, 'SIGKILL')
  }
}

export function directory(scope, dir = '.') {
  if (typeof dir !== 'string' || !dir.trim()) throw new Error('Invalid cwd')
  return resolve(scope.cwd, dir)
}

// One byte budget across both pipes. The merged view references the same
// chunks, and the listeners keep draining even after the budget is exhausted.
function capture(protocol) {
  const defaultLimit = 16 * 1024 * 1024
  const limit = protocol ? defaultLimit : Number(process.env.CODE_MODE_MAX_CMD_BYTES ?? defaultLimit)
  if (!Number.isSafeInteger(limit) || limit <= 0)
    throw new RangeError('CODE_MODE_MAX_CMD_BYTES must be a positive integer')
  const stdout = [], stderr = [], combined = []
  const truncated = new Set()
  let remaining = limit
  function collect(target, data) {
    if (data.length > remaining) {
      truncated.add(target)
      truncated.add(combined)
    }
    if (!remaining) return
    const chunk = data.subarray(0, remaining)
    target.push(chunk)
    combined.push(chunk)
    remaining -= chunk.length
  }
  function decode(chunks) {
    const text = Buffer.concat(chunks).toString()
    if (!truncated.has(chunks)) return text
    if (protocol) throw new Error('Host hook response exceeded byte limit')
    return text + '\n[command output truncated at ' + limit + ' bytes]'
  }
  return {
    stdout: data => collect(stdout, data),
    stderr: data => collect(stderr, data),
    result() {
      const out = decode(stdout)
      const err = decode(stderr)
      const merged = stderr.length || truncated.has(stderr) ? decode(combined) : out
      return { stdout: out, stderr: err, combined: merged }
    },
  }
}

// execFile drops detached on Node 24. spawn with argv keeps shell=false and setsid.
export async function run(scope, bin, args, { cwd, env, timeout, input, protocol = false } = {}) {
  scope.signal.throwIfAborted()
  if (timeout !== undefined && (!Number.isSafeInteger(timeout) || timeout <= 0 || timeout > 2147483647))
    throw new RangeError('timeout must be a positive integer <= 2147483647')
  const output = capture(protocol)
  const child = spawn(bin, args, { cwd: directory(scope, cwd), env, detached: true })
  let failure, stopping, timer
  function cancel(error) {
    failure ??= error
    if (child.pid) stopping ??= stop(child.pid)
  }
  const abort = () => cancel(scope.signal.reason)
  scope.signal.addEventListener('abort', abort, { once: true })
  if (timeout) timer = setTimeout(() => cancel(new Error(`Command timed out after ${timeout}ms`)), timeout)
  const exited = new Promise(resolve => {
    child.once('exit', resolve)
    // A failed spawn emits error and close without exit.
    child.once('error', () => resolve(null))
  })
  const closed = new Promise(resolve => child.once('close', resolve))
  child.on('error', cancel)
  child.stdin.on('error', error => {
    if (!protocol && (error.code === 'EPIPE' || error.code === 'ERR_STREAM_DESTROYED')) return
    cancel(error)
  })
  child.stdin.end(input)
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('error', cancel)
  }
  child.stdout.on('data', output.stdout)
  child.stderr.on('data', output.stderr)
  const exitCode = await exited
  clearTimeout(timer)
  // Descendants may inherit both pipes and indefinitely postpone close.
  await Promise.race([closed, delay(100, undefined, { ref: false })])
  scope.signal.removeEventListener('abort', abort)
  if (child.pid) await (stopping ?? stop(child.pid))
  child.stdout.destroy()
  child.stderr.destroy()
  if (failure) throw failure
  if (exitCode === null) throw new Error(`${bin} terminated by signal ${child.signalCode}`)
  return { exitCode, ...output.result() }
}
