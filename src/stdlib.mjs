// Compiled inside the context. Keep all state (including counters and time origin) per VM.
export function createStdlib(log, pwd, { TextEncoder, TextDecoder }) {
  const clock = Date.now
  const origin = clock()
  let elapsed = 0
  function now() {
    elapsed = Math.max(elapsed, clock() - origin)
    return elapsed
  }
  function queueMicrotask(fn) {
    if (typeof fn !== 'function') throw new TypeError('Expected a function')
    void Promise.resolve().then(() => { fn() })
  }
  const timers = new Map()
  const counters = new Map()
  const console = {
    log, warn: log, error: log, info: log, debug: log, dir: log, table: log,
    assert(condition, ...args) {
      if (!condition) log('Assertion failed:', ...args)
    },
    time(label = 'default') {
      const key = String(label)
      if (timers.has(key)) log('Timer already exists:', key)
      else timers.set(key, now())
    },
    timeEnd(label = 'default') {
      const key = String(label)
      if (!timers.has(key)) return log('Timer does not exist:', key)
      log(key + ': ' + (now() - timers.get(key)) + 'ms')
      timers.delete(key)
    },
    count(label = 'default') {
      const key = String(label)
      const count = (counters.get(key) ?? 0) + 1
      counters.set(key, count)
      log(key + ': ' + count)
    },
    countReset(label = 'default') {
      if (!counters.delete(String(label))) log('Counter does not exist:', label)
    },
  }

  function structuredClone(input, options) {
    if (options?.transfer?.length) throw new TypeError('Transfer list is not supported')
    const seen = new Map()
    function clone(value) {
      if (typeof value === 'function' || typeof value === 'symbol' || value instanceof Promise ||
          value instanceof WeakMap || value instanceof WeakSet || value instanceof Symbol) {
        const error = new Error('Cannot clone ' + typeof value)
        error.name = 'DataCloneError'
        throw error
      }
      if (value === null || typeof value !== 'object') return value
      if (seen.has(value)) return seen.get(value)
      let copy
      if (value instanceof Date) copy = new Date(value.getTime())
      else if (value instanceof RegExp) copy = new RegExp(value.source, value.flags)
      else if (value instanceof ArrayBuffer) copy = value.slice(0)
      else if (value instanceof DataView)
        copy = new DataView(clone(value.buffer), value.byteOffset, value.byteLength)
      else if (ArrayBuffer.isView(value))
        copy = new value.constructor(clone(value.buffer), value.byteOffset, value.length)
      else if (value instanceof Map) copy = new Map()
      else if (value instanceof Set) copy = new Set()
      else if (value instanceof Error) {
        const types = [TypeError, RangeError, ReferenceError, SyntaxError, EvalError, URIError]
        const Type = types.find(type => value instanceof type) ?? Error
        copy = new Type(value.message)
        copy.stack = value.stack
      } else copy = Array.isArray(value) ? new Array(value.length) : {}

      // Record the destination before following edges, including keys and error causes.
      seen.set(value, copy)
      if (copy instanceof Map) {
        for (const [key, item] of value) copy.set(clone(key), clone(item))
      } else if (copy instanceof Set) {
        for (const item of value) copy.add(clone(item))
      } else if (copy instanceof Error) {
        if (Object.hasOwn(value, 'cause'))
          Object.defineProperty(copy, 'cause', { value: clone(value.cause), writable: true, configurable: true })
      } else if (Array.isArray(copy) || Object.getPrototypeOf(copy) === Object.prototype) {
        for (const key of Object.keys(value)) {
          Object.defineProperty(copy, key, {
            value: clone(value[key]), writable: true, enumerable: true, configurable: true,
          })
        }
      }
      return copy
    }
    return clone(input)
  }

  const encoder = new TextEncoder()
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  function string(value) {
    if (typeof value === 'symbol') throw new TypeError('Cannot convert a Symbol value to a string')
    return String(value).toWellFormed()
  }
  function decode(value) {
    const raw = value.replaceAll('+', ' ')
    try {
      return decodeURIComponent(raw)
    } catch {
      // Form decoding preserves malformed escapes and replaces invalid UTF-8.
      const bytes = encoder.encode(raw)
      let written = 0
      for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] === 37 && i + 2 < bytes.length) {
          const hex = String.fromCharCode(bytes[i + 1], bytes[i + 2])
          if (/^[\da-f]{2}$/i.test(hex)) {
            bytes[written++] = parseInt(hex, 16)
            i += 2
            continue
          }
        }
        bytes[written++] = bytes[i]
      }
      return decoder.decode(bytes.subarray(0, written))
    }
  }
  function encode(value) {
    return encodeURIComponent(value).replaceAll('%20', '+')
      .replace(/[!'()~]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  }
  function requireArgs(args, count) {
    if (args.length < count) throw new TypeError('URLSearchParams requires more arguments')
  }
  class URLSearchParams {
    #pairs = []
    constructor(init = '') {
      if (init == null) return
      if (typeof init === 'object' || typeof init === 'function') {
        if (init[Symbol.iterator] != null) {
          for (const entry of init) {
            const pair = [...entry]
            if (pair.length !== 2) throw new TypeError('Expected [key, value] pairs')
            this.append(...pair)
          }
        } else {
          for (const [key, value] of Object.entries(init)) this.set(key, value)
        }
        return
      }
      for (const field of string(init).replace(/^\?/, '').split('&')) {
        if (!field) continue
        const at = field.indexOf('=')
        this.#pairs.push(at < 0 ? [decode(field), ''] :
          [decode(field.slice(0, at)), decode(field.slice(at + 1))])
      }
    }
    get size() { return this.#pairs.length }
    append(name, value) {
      requireArgs(arguments, 2)
      this.#pairs.push([string(name), string(value)])
    }
    get(name) {
      requireArgs(arguments, 1)
      const key = string(name)
      return this.#pairs.find(([k]) => k === key)?.[1] ?? null
    }
    getAll(name) {
      requireArgs(arguments, 1)
      const key = string(name)
      return this.#pairs.filter(([k]) => k === key).map(([, v]) => v)
    }
    #matches(name, value) {
      const key = string(name)
      const expected = value === undefined ? undefined : string(value)
      return ([k, v]) => k === key && (expected === undefined || expected === v)
    }
    has(name, value = undefined) {
      requireArgs(arguments, 1)
      return this.#pairs.some(this.#matches(name, value))
    }
    delete(name, value = undefined) {
      requireArgs(arguments, 1)
      const matches = this.#matches(name, value)
      this.#pairs = this.#pairs.filter(pair => !matches(pair))
    }
    set(name, value) {
      requireArgs(arguments, 2)
      const key = string(name)
      const item = string(value)
      const first = this.#pairs.findIndex(([k]) => k === key)
      if (first < 0) this.#pairs.push([key, item])
      else {
        this.#pairs[first][1] = item
        this.#pairs = this.#pairs.filter(([k], i) => k !== key || i === first)
      }
    }
    sort() {
      this.#pairs.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    }
    *entries() {
      for (let i = 0; i < this.size; i++) yield [...this.#pairs[i]]
    }
    *keys() { for (const [key] of this) yield key }
    *values() { for (const [, value] of this) yield value }
    [Symbol.iterator]() { return this.entries() }
    forEach(fn, thisArg) {
      if (typeof fn !== 'function') throw new TypeError('Expected a function')
      for (const [key, value] of this) fn.call(thisArg, value, key, this)
    }
    toString() {
      return this.#pairs.map(([key, value]) => encode(key) + '=' + encode(value)).join('&')
    }
  }
  return { console, performance: { now }, queueMicrotask, pwd, structuredClone, URLSearchParams }
}
