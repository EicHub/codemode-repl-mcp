// This entire function is compiled inside the VM. The only bridge takes a
// primitive string and returns undefined. Neither host promises nor errors enter the VM.
export function install(send, createPath, createCodec, createStdlib) {
  let cwd
  const stringify = JSON.stringify
  const parse = JSON.parse
  const waiting = Object.create(null)
  let seq = 0
  function request(op, ...args) {
    return new Promise((resolve, reject) => {
      const id = ++seq
      const frame = stringify({ id, op, args })
      waiting[id] = { resolve, reject }
      send(frame)
    })
  }
  function display(value) {
    if (value instanceof Error || value instanceof RegExp) return String(value)
    if (value instanceof Set) return [...value]
    if (value instanceof Map) {
      const entries = [...value]
      return entries.every(([k]) => typeof k === 'string' && k !== '__proto__')
        ? Object.fromEntries(entries) : entries
    }
    if (ArrayBuffer.isView(value) && !(value instanceof DataView))
      return value.length <= 64 ? [...value] : value.constructor.name + '(' + value.length + ')'
    if (value instanceof stdlib.URLSearchParams) return String(value)
    return value
  }
  function format(value) {
    if (typeof value === 'bigint') return value + 'n'
    if (value instanceof RegExp || value instanceof stdlib.URLSearchParams) return String(value)
    if (ArrayBuffer.isView(value) && value.length > 64) return display(value)
    if (typeof value !== 'object' || value === null || value instanceof Error) return String(value)
    const ancestors = []
    return stringify(value, function (_, v) {
      if (typeof v === 'bigint') return v + 'n'
      if (v && typeof v === 'object') {
        while (ancestors.length && ancestors.at(-1).output !== this) ancestors.pop()
        if (ancestors.some(entry => entry.source === v)) return '[Circular]'
        const output = display(v)
        ancestors.push({ source: v, output })
        return output
      }
      return v
    })
  }
  function log(...values) {
    send(stringify({ log: values.map(format).join(' ') }))
  }
  function lines(text) {
    const all = text.split(/\r?\n/)
    if (all.at(-1) === '') all.pop()
    return all
  }
  class ShellError extends Error {
    constructor(command, result) {
      let hint = String(command).includes('\x08')
        ? ' (hint: command contains \\x08 backspace; \\b inside a JS template literal becomes backspace — escape as \\\\b or use rg(/.../))'
        : ''
      if (/\bpython3?\s+-c\b/.test(command) && result.stderr.includes('SyntaxError'))
        hint += ' (hint: use $("python3 -").stdin(script) for multi-line Python to avoid quote/newline escaping)'
      if (command === 'fd' && result.stderr.includes('regex parse error'))
        hint += " (hint: fd pattern is regex by default; use { glob: true } for '*.py' or { extension: 'py' })"
      super(`${command} exited with code ${result.exitCode} ${result.stderr}${hint}`)
      Object.assign(this, result, { name: 'ShellError', command })
    }
  }
  class QueryPromise {
    constructor(kind, ...args) {
      this.kind = kind
      this.args = args
    }
    assertMutable() {
      if (this.pending) throw new Error('Cannot modify options after command has started')
    }
    nothrow() {
      this.assertMutable()
      this.allowFailure = true
      return this
    }
    #setOption(key, value) {
      this.assertMutable()
      const options = this.args.at(-1)
      // Keep the invalid-options marker for the host's usage diagnostic.
      if (options !== null) options[key] = value
      return this
    }
    cwd(dir) { return this.#setOption('cwd', dir) }
    timeout(ms) { return this.#setOption('timeoutMs', ms) }
    quiet() { return this }
    async execute() {
      const result = await request(this.kind, ...this.args)
      const empty = this.kind === 'rg' && result.exitCode === 1
      if (!this.allowFailure && result.exitCode !== 0 && !empty)
        throw new ShellError(this.kind === 'shell' ? this.args[0] : this.kind, result)
      const ndjson = this.kind === 'rg'
      return Object.defineProperties(result, {
        text: { get: () => result.stdout },
        lines: { get: () => lines(result.stdout) },
        ok: { get: () => result.exitCode === 0 },
        json: {
          value: () => ndjson
            ? result.lines.filter(line => line.trim()).map(line => parse(line))
            : parse(result.stdout),
        },
        [Symbol.iterator]: { value: () => result.lines.values() },
      })
    }
    then(ok, fail) { return (this.pending ??= this.execute()).then(ok, fail) }
    catch(fail) { return (this.pending ??= this.execute()).catch(fail) }
    finally(done) { return (this.pending ??= this.execute()).finally(done) }
    async text() { return (await this).stdout }
    async lines() { return lines(await this.text()) }
    async json() { return (await this).json() }
    async matches() {
      if (this.kind !== 'rg') throw new TypeError('.matches() is only supported on rg()')
      this.assertMutable()
      const opts = this.args.at(-1)
      if (opts !== null) opts.json = true
      const events = await this.json()
      return events
        .filter(e => e.type === 'match' && e.data?.path?.text && typeof e.data?.lines?.text === 'string')
        .map(e => ({
          file: e.data.path.text,
          line: e.data.line_number,
          text: e.data.lines.text.replace(/\r?\n$/, ''),
        }))
    }
  }
  class ShellPromise extends QueryPromise {
    stdin(text) {
      this.assertMutable()
      if (typeof text !== 'string') throw new TypeError('stdin(text) only accepts a string')
      this.args[1].stdin = text
      return this
    }
    env(vars) {
      this.assertMutable()
      Object.assign(this.args[1].env, vars)
      return this
    }
    async combined() { return (await this).combined }
    async stderr() { return (await this).stderr }
  }
  function quote(value) {
    return "'" + String(value).replaceAll("'", "'\\''") + "'"
  }
  function normalizeTimeout(opts) {
    if (!Object.hasOwn(opts, 'timeout')) return
    if (Object.hasOwn(opts, 'timeoutMs') && opts.timeout !== opts.timeoutMs)
      throw new TypeError('timeout conflicts with timeoutMs')
    opts.timeoutMs = opts.timeout
    delete opts.timeout
  }
  function $(cmd, ...params) {
    if (Array.isArray(cmd)) {
      cmd = cmd.reduce((text, part, i) => {
        const arg = params[i - 1]
        return text + (Array.isArray(arg) ? arg.map(quote).join(' ') : quote(arg)) + part
      })
      params = []
    }
    const [arg] = params
    if (params.length > 1 || (arg !== undefined && typeof arg !== 'number' && !plain(arg)))
      throw new TypeError('Expected $(cmd, timeoutMs or plain options object)')
    const opts = plain(arg) ? { ...arg } : { timeoutMs: arg }
    normalizeTimeout(opts)
    const { cwd, timeoutMs, env = {}, stdin, nothrow = false, ...unknown } = opts
    if (Reflect.ownKeys(unknown).length)
      throw new TypeError('Unknown option: ' + String(Reflect.ownKeys(unknown)[0]))
    if (!plain(env) || typeof nothrow !== 'boolean')
      throw new TypeError('Invalid env or nothrow option')
    const command = new ShellPromise('shell', cmd, { cwd, timeoutMs, env: Object.create(null) })
    command.env(env)
    if (stdin !== undefined) command.stdin(stdin)
    return nothrow ? command.nothrow() : command
  }
  const { binary, ...codec } = createCodec()
  function ls(dir = '.', opts = {}) {
    if (!plain(opts) || Reflect.ownKeys(opts).some(key => typeof key !== 'string' || typeof opts[key] !== 'boolean'))
      throw new TypeError('ls only accepts boolean options: hidden, fullPath, withTypes')
    return request('ls', dir, opts)
  }
  function file(path) {
    const text = () => request('read', path)
    async function excerpt(n, tail) {
      if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Line count must be a non-negative safe integer')
      const rows = lines(await text())
      return (tail && n ? rows.slice(-n) : rows.slice(0, n)).join('\n')
    }
    return {
      text, read: text,
      head: (n = 20) => excerpt(n, false),
      tail: (n = 20) => excerpt(n, true),
      bytes: async () => binary(await request('bytes', path)),
      append: content => request('append', path, content),
      lines: async () => lines(await text()),
      json: async () => parse(await text()),
      exists: () => request('exists', path),
      stat: () => request('stat', path),
      write: content => request('write', path, content),
      edit: (...args) => request('edit', path, ...args),
      async slice(start, end) {
        for (const n of end === undefined ? [start] : [start, end]) {
          if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('Line numbers must be positive integers')
        }
        if (end !== undefined && end < start)
          throw new RangeError('slice(startLine, endLine) is 1-based inclusive; endLine must be >= startLine')
        return lines(await text()).slice(start - 1, end).join('\n')
      },
    }
  }
  function plain(value) {
    if (!value || typeof value !== 'object') return false
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
  }
  function query(kind, pattern, ...args) {
    if (args.at(-1) === undefined) args.pop()
    const options = plain(args.at(-1)) ? { ...args.pop() } : {}
    normalizeTimeout(options)
    if (args.length === 1 && args[0] === undefined) args.pop()
    const aliases = ['path', 'paths'].filter(key => Object.hasOwn(options, key))
    if (aliases.length) {
      if (args.length || aliases.length > 1) throw new TypeError('Positional paths conflict with path/paths option')
      args.push(options[aliases[0]])
      delete options[aliases[0]]
    }
    const paths = args.length === 1 && Array.isArray(args[0]) ? args[0] : args
    // Reject invalid positions before JSON can turn a Date into a path.
    if (args.length && (!paths.length || !paths.every(p => typeof p === 'string')))
      return new QueryPromise(kind, pattern, '.', null)
    if (pattern instanceof RegExp) {
      if (/[^ig]/.test(pattern.flags)) throw new Error(kind + ' RegExp only supports i/g flags')
      if (options.fixedStrings === true) throw new Error(kind + ' RegExp cannot be combined with fixedStrings')
      if (pattern.ignoreCase) options.ignoreCase = true
      pattern = pattern.source
    }
    return new QueryPromise(kind, pattern, paths.length ? paths : '.', options)
  }
  function require() {
    throw new Error('require() is disabled in the REPL; use built-in globals directly: file, edit, write, rg, fd, $, path')
  }
  const globals = globalThis
  const { getOwnPropertyNames, getOwnPropertyDescriptor, keys, create } = Object
  const { isArray } = Array
  const { is } = Object
  const Snapshot = Map
  let previous = new Snapshot()
  function variables() {
    // Compare against the last completed turn, even when vars() runs mid-turn.
    const current = new Snapshot()
    for (const name of getOwnPropertyNames(globals)) {
      if (builtins.has(name)) continue
      const value = getOwnPropertyDescriptor(globals, name)?.value
      if (value !== undefined && !is(value, previous.get(name))) current.set(name, value)
    }
    for (const [name, value] of previous) {
      if (is(value, getOwnPropertyDescriptor(globals, name)?.value)) current.set(name, value)
    }
    return current
  }
  function shape(value, compact = false) {
    if (value === null) return ['null']
    if (typeof value === 'string') {
      const size = value.length
      return ['string', size >= 1024 ? Math.ceil(size / 1024) + 'K' : size]
    }
    if (typeof value !== 'object') return [typeof value]
    try {
      if (isArray(value)) return ['Array', getOwnPropertyDescriptor(value, 'length').value]
      // Counting a large index on every turn would negate the benefit of keeping it.
      return compact ? ['Object'] : ['Object', keys(value).length]
    } catch {
      // Revoked proxies still have a binding but cannot be inspected.
      return ['object']
    }
  }
  function vars() {
    const summary = create(null)
    for (const [name, value] of variables()) {
      const [type, size] = shape(value)
      summary[name] = size === undefined ? type : `${type}(${size})`
    }
    return summary
  }
  function radar() {
    previous = variables()
    const labels = []
    for (const [name, value] of previous) {
      if (labels.length === 8) break
      const short = name.length > 32 ? name.slice(0, 31) + '…' : name
      const [, size] = shape(value, true)
      const label = short.replace(/[\r\n\u2028\u2029]/g, ' ')
      labels.push(size === undefined ? label : `${label}(${size})`)
    }
    if (previous.size > 8) labels.push('+' + (previous.size - 8))
    return labels.join(', ')
  }
  const stdlib = createStdlib(log, () => cwd, codec)
  Object.assign(globals, {
    ...codec, ls,
    path: createPath(() => cwd), require, vars,
    $, file, log, ShellError, ...stdlib,
    rg: (...args) => query('rg', ...args),
    fd: (pattern, ...args) => query('fd', pattern ?? '', ...args),
    edit: (...args) => request('edit', ...args),
    write: (...args) => request('write', ...args),
    sleep: ms => request('sleep', ms),
    _out: Object.create(null), $_: undefined, _last: undefined,
  })
  const builtins = new Set(getOwnPropertyNames(globals))
  return {
    radar,
    setCwd(value) { cwd = value },
    receive(frame) {
      const { id, value, error } = parse(frame)
      const callback = waiting[id]
      delete waiting[id]
      if (error) callback.reject(new Error(error))
      else callback.resolve(value)
    },
    async finish(value) {
      try {
        const result = await value
        globalThis.$_ = globalThis._last = result
        send(stringify({ done: true, result: result === undefined ? '' : format(result) }))
      } catch (error) {
        send(stringify({ done: true, error: String(error) }))
      }
    },
  }
}
