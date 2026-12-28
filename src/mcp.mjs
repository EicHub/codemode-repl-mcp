import { createInterface } from 'node:readline'
import { Runtime } from './runtime.mjs'

const tools = [
  {
    name: 'repl',
    description:
      'Persistent JS REPL for multi-hop search+slice, filtering, parsing, and batch multi-file edits+tests in 1 step. '
      + 'Hard goal: MINIMIZE LLM request steps — combine rg().matches() -> Promise.all(file().slice()) or batch edits + tests inside ONE call, and keep printed summaries < 8.5 KB (0 truncations; never console.log whole source files). '
      + 'Top-level await & Promise.all supported; top-level const/let/var persist across calls. No require/import or Buffer. Built-in globals (.d.ts): '
      + 'rg(pat: string|RegExp, paths?, opts?): QueryPromise (.matches(): Promise<{file,line,text}[]>, .lines(), .text(), .json()); '
      + 'fd(pat?: string|null, paths?, opts?): QueryPromise (pat is regex; use {extension:"py"} or {glob:true} for "*.py"); '
      + '$(cmd, {cwd?,timeout?,env?,stdin?,nothrow?}) / $`cmd`: ShellPromise (.stdin/.cwd/.env/.timeout/.nothrow/.quiet/.text()/.lines()/.json()/.stderr()/.combined()); '
      + 'Chain .matches()/.lines()/.text()/.json() on rg/fd/$ (bare await returns {text,lines,ok,json()}, iterable; supports .catch()/.finally()). '
      + 'file(p): {text(),read(),lines():Promise<string[]>,slice(start,end):Promise<string>,head(n?),tail(n?),json(),bytes(),stat(),exists(),write(s),append(s),edit(old,new,{replaceAll}?)}; '
      + 'edit(p,old,new,{replaceAll}?); write(p,s); pwd(); path; '
      + 'ls(dir?,{hidden?,fullPath?,withTypes?}) (withTypes entries have boolean isFile/isDirectory/isSymbolicLink properties, NOT methods); '
      + 'vars(); $_; _out[id]; console/log; TextEncoder/TextDecoder; btoa/atob; URLSearchParams; structuredClone; performance.now(); sleep(ms). '
      + 'Pass code (optional description, cwd, timeout_ms 1000-300000).',
    inputSchema: {
      type: 'object',
      required: ['code'],
      additionalProperties: false,
      properties: {
        code: { type: 'string', description: 'JavaScript code to evaluate in the persistent REPL.' },
        description: { type: 'string', description: 'Optional short summary of what this eval does.' },
        timeout_ms: { type: 'integer', minimum: 1000, maximum: 300000, default: 60000 },
        cwd: { type: 'string', minLength: 1, description: 'Working directory for this eval.' },
      },
    },
  },
  {
    name: 'repl_reset',
    description: 'Reset the persistent JS session and clear stored variables and _out cache.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
]

const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x)

function validate(name, args) {
  const schema = tools.find(t => t.name === name)?.inputSchema
  if (!schema || !isObject(args)) return false
  if (Object.keys(args).some(k => !Object.hasOwn(schema.properties, k))) return false
  if (name === 'repl_reset') return true
  const { code, description = '', timeout_ms: ms = 60000, cwd = '.' } = args
  return typeof code === 'string' && typeof description === 'string' &&
    typeof cwd === 'string' && cwd.trim().length > 0 &&
    Number.isInteger(ms) && ms >= 1000 && ms <= 300000
}

export function serve() {
  const runtime = new Runtime()
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  const controllers = new Map()
  let queue = Promise.resolve()
  const send = (id, body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n')
  const fail = (id, code, message) => send(id, { error: { code, message } })

  async function handle(message) {
    if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string')
      return fail(null, -32600, 'Invalid JSON-RPC request')
    const { id, method, params = {} } = message
    if (id === undefined) {
      if (method === 'notifications/cancelled')
        controllers.get(params?.requestId)?.abort(new Error('Request cancelled'))
      return
    }
    if (!['number', 'string'].includes(typeof id) || controllers.has(id))
      return fail(null, -32600, 'Invalid or duplicate request ID')
    const reply = result => send(id, { result })
    if (!isObject(params)) return fail(id, -32602, 'Params must be an object')
    try {
      if (method === 'initialize') {
        await runtime.ready()
        return reply({
          protocolVersion: params.protocolVersion === '2024-11-05' ? '2024-11-05' : '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'codemode-repl-mcp', version: '0.1.0' },
        })
      }
      if (method === 'ping') return reply({})
      if (method === 'tools/list') return reply({ tools })
      if (method !== 'tools/call') return fail(id, -32601, 'Unknown method')
      const { name, arguments: args = {} } = params
      if (!validate(name, args))
        return fail(id, -32602, 'Invalid tool or arguments (timeout_ms must be an integer in 1000..300000)')
      const controller = new AbortController()
      controllers.set(id, controller)
      const job = queue.then(async () => {
        if (controller.signal.aborted) return
        if (name === 'repl_reset') {
          await runtime.reset()
          return reply({ content: [{ type: 'text', text: 'REPL state reset.' }] })
        }
        const result = await runtime.eval(args, controller.signal)
        if (!controller.signal.aborted) reply(result)
      })
      queue = job.catch(error => fail(id, -32603, error.message))
      await queue
    } catch (error) {
      fail(id, -32603, error.message)
    } finally {
      controllers.delete(id)
    }
  }

  input.on('line', line => {
    if (!line.trim()) return
    try {
      void handle(JSON.parse(line))
    } catch {
      fail(null, -32700, 'JSON parse error')
    }
  })

  function shutdown() {
    for (const ctl of controllers.values()) ctl.abort(new Error('Connection closed'))
    input.close()
    process.stdin.pause()
    void queue.finally(() => runtime.reset())
  }
  input.once('close', shutdown)
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}
