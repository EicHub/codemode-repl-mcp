import { Worker } from 'node:worker_threads'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { files } from './files.mjs'
import { shell, query } from './commands.mjs'

async function action(scope, { op, args }) {
  scope.signal.throwIfAborted()
  if (op === 'shell') return shell(scope, ...args)
  if (op === 'rg' || op === 'fd') return query(scope, op, ...args)
  if (op === 'sleep') {
    if (!Number.isSafeInteger(args[0]) || args[0] < 0 || args[0] > 2147483647)
      throw new Error('Invalid sleep duration')
    return delay(args[0], undefined, { signal: scope.signal })
  }
  return files(scope, op, ...args)
}

function execute(worker, scope, code, controller) {
  const active = new Set()
  const { signal } = scope
  const { promise, resolve, reject } = Promise.withResolvers()
  let grace
  function abort() {
    worker.postMessage({ cancel: String(signal.reason) })
    grace = setTimeout(() => reject(signal.reason), 300)
  }
  function receive({ request, log, done, result, error, radar }) {
    if (request) {
      const id = request.id
      if (signal.aborted) {
        worker.postMessage({ id, error: String(signal.reason) })
        return
      }
      const job = action(scope, request).then(
        value => worker.postMessage({ id, value }),
        e => worker.postMessage({ id, error: e.message || String(e) }),
      )
      active.add(job)
      job.then(() => active.delete(job), reject)
    } else if (log !== undefined) scope.logs.push(log)
    else if (done) resolve({ result, error: signal.aborted ? String(signal.reason) : error, radar })
  }
  signal.addEventListener('abort', abort, { once: true })
  worker.on('message', receive)
  worker.once('error', reject)
  worker.postMessage({ code, cwd: scope.cwd })
  return promise.catch(error => {
    controller.abort(error)
    throw error
  }).finally(async () => {
    clearTimeout(grace)
    worker.off('message', receive)
    worker.off('error', reject)
    signal.removeEventListener('abort', abort)
    await Promise.allSettled(active)
  })
}

function previewEnds(text, available) {
  const bytes = Buffer.from(text, 'utf8')
  const split = Math.floor(available * 0.7)
  let end = split
  let start = bytes.length - (available - split)
  // Move both cuts out of UTF-8 continuation bytes, rounding inward.
  while ((bytes[end] & 0xc0) === 0x80) end--
  while (start < bytes.length && (bytes[start] & 0xc0) === 0x80) start++
  return [bytes.toString('utf8', 0, end), bytes.toString('utf8', start)]
}

export class Runtime {
  #worker
  #ready
  #id = 0
  #session = join(process.env.CODE_MODE_SCRATCH_DIR ?? join(tmpdir(), 'codemode-repl-mcp'), randomUUID())
  #limit = Number(process.env.CODE_MODE_MAX_OUTPUT_BYTES ?? 9600)

  constructor() {
    if (!Number.isSafeInteger(this.#limit) || this.#limit < 1)
      throw new Error('CODE_MODE_MAX_OUTPUT_BYTES must be a positive integer')
  }

  ready() {
    if (!this.#worker) {
      const worker = this.#worker = new Worker(new URL('./worker.mjs', import.meta.url))
      this.#ready = new Promise((resolve, reject) => {
        worker.once('message', resolve)
        worker.on('error', error => {
          reject(error)
          if (this.#worker === worker) this.#worker = undefined
        })
      })
    }
    return this.#ready
  }

  async reset() {
    const worker = this.#worker
    this.#worker = undefined
    await worker?.terminate()
  }

  async #preview(id, header, text) {
    const full = text ? header + '\n' + text : header
    if (Buffer.byteLength(full, 'utf8') <= this.#limit) return full
    await mkdir(this.#session, { recursive: true, mode: 0o700 })
    const path = join(this.#session, `uncut-${id}.txt`)
    await writeFile(path, text, { mode: 0o600, flag: 'wx' })
    this.#worker?.postMessage({ store: id, text })
    const reference = this.#worker ? `_out[${id}] · ` : ''
    let lines = text.endsWith('\n') ? 0 : 1
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\n') lines++
    }
    const marker = `\n… [total ${text.length} chars / ${lines} lines · ${reference}${path}] …\n`
    const available = this.#limit - Buffer.byteLength(header + '\n' + marker, 'utf8')
    if (available <= 0) return header + '\n' + marker.trim()
    const [head, tail] = previewEnds(text, available)
    return header + '\n' + head + marker + tail
  }

  async eval({ code, cwd = '.', timeout_ms = 60000 }, cancel) {
    const start = performance.now()
    const id = ++this.#id
    const timer = new AbortController()
    const alarm = setTimeout(() => timer.abort(new Error(`Timed out after ${timeout_ms}ms`)), timeout_ms)
    const signal = AbortSignal.any([timer.signal, cancel])
    const scope = { cwd: resolve(cwd), signal, logs: [], notes: [] }
    let isError = false
    let executing = false
    let metadata = ''
    try {
      if (!(await stat(scope.cwd)).isDirectory()) throw new Error('cwd must be an existing directory')
      await this.ready()
      signal.throwIfAborted()
      executing = true
      const { result, error, radar } = await execute(this.#worker, scope, code, timer)
      if (radar) metadata = ' · vars: ' + radar
      isError = error !== undefined
      if (isError || result) scope.logs.push(error ?? result)
    } catch (e) {
      isError = true
      scope.logs.push(String(e))
      if (executing) {
        await this.reset()
        scope.logs.push('Worker blocked or crashed; REPL was reset (previous overflow files remain readable via file(path))')
      }
    } finally {
      clearTimeout(alarm)
    }
    const body = [...scope.logs, ...scope.notes].join('\n')
    const ms = Math.round(performance.now() - start)
    const header = `[eval #${id}${isError ? ' · ERROR' : ''} · ${ms}ms${metadata}]`
    const text = await this.#preview(id, header, body)
    return { isError, content: [{ type: 'text', text }] }
  }
}
