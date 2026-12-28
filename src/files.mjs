import { mkdir, open, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { hook } from './hooks.mjs'

const locks = new Map()
const byteLimit = 16 * 1024 * 1024

async function readBytes(path, signal) {
  await requireRegular(path)
  const handle = await open(path)
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new Error('Target must be a regular file')
    const tooLarge = () => new RangeError('bytes() limit is 16 MiB')
    if (info.size > byteLimit) throw tooLarge()
    // Bound the read even if the file grows or stat reports a virtual size.
    const stream = handle.createReadStream({ end: byteLimit, autoClose: false, signal })
    const data = await stream.toArray()
    const size = data.reduce((sum, chunk) => sum + chunk.length, 0)
    if (size > byteLimit) throw tooLarge()
    return Buffer.concat(data, size).toString('base64')
  } finally {
    await handle.close()
  }
}

async function ls(path, opts) {
  if (!opts || typeof opts !== 'object' || Array.isArray(opts) ||
      Object.entries(opts).some(([k, v]) => !['hidden', 'fullPath', 'withTypes'].includes(k) ||
        typeof v !== 'boolean'))
    throw new TypeError('ls only accepts boolean options: hidden, fullPath, withTypes')
  if (!(await stat(path)).isDirectory()) throw new Error('Target must be a directory')
  const entries = await readdir(path, { withFileTypes: true })
  return entries.filter(entry => opts.hidden || !entry.name.startsWith('.'))
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    .map(entry => {
      const { name } = entry
      const full = resolve(path, name)
      if (!opts.withTypes) return opts.fullPath ? full : name
      return {
        name,
        ...(opts.fullPath ? { path: full } : {}),
        isFile: entry.isFile(),
        isDirectory: entry.isDirectory(),
        isSymbolicLink: entry.isSymbolicLink(),
      }
    })
}

async function requireRegular(path, allowMissing = false) {
  try {
    if (!(await stat(path)).isFile()) throw new Error('Target must be a regular file')
  } catch (error) {
    if (!allowMissing || error.code !== 'ENOENT') throw error
  }
}

export async function files(scope, op, name, ...args) {
  if (typeof name !== 'string' || !name.trim() || name.includes('\0') ||
      name.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(name))
    throw new Error('Expected a local file path')
  const path = resolve(scope.cwd, name)
  const input = { file_path: path }
  const writing = op === 'write' || op === 'append'
  if (!writing) await hook(scope, 'Read', input)
  scope.signal.throwIfAborted()
  if (op === 'ls') return ls(path, args[0])
  if (op === 'bytes') return readBytes(path, scope.signal)
  if (op === 'stat' || op === 'exists') {
    try {
      const info = await stat(path)
      return op === 'exists' || { ...info, isFile: info.isFile(), isDirectory: info.isDirectory() }
    } catch (error) {
      if (op === 'exists' && error.code === 'ENOENT') return false
      throw error
    }
  }
  if (op === 'read') {
    await requireRegular(path)
    return readFile(path, { encoding: 'utf8', signal: scope.signal })
  }
  if (!writing && op !== 'edit') throw new Error('Unknown file operation: ' + op)
  // Serialize read-modify-write for the same pathname within Promise.all.
  const previous = locks.get(path)
  const work = async () => {
    scope.signal.throwIfAborted()
    if (writing) {
      const [content] = args
      if (typeof content !== 'string') throw new Error('content must be a string')
      await mkdir(dirname(path), { recursive: true })
      await requireRegular(path, true)
      scope.signal.throwIfAborted()
      await writeFile(path, content, { flag: op === 'append' ? 'a' : 'w' })
      await hook(scope, 'Write', { ...input, content })
      return path
    }
    const [old, replacement, opts = {}] = args
    if (!opts || typeof opts !== 'object' || Array.isArray(opts) ||
        Object.keys(opts).some(key => key !== 'replaceAll'))
      throw new Error('edit options only permit { replaceAll }')
    const { replaceAll = false } = opts
    if (typeof old !== 'string' || !old || typeof replacement !== 'string' ||
        typeof replaceAll !== 'boolean')
      throw new Error('Invalid edit arguments: oldStr must be a non-empty string')
    await requireRegular(path)
    const text = await readFile(path, { encoding: 'utf8', signal: scope.signal })
    const parts = text.split(old)
    const count = parts.length - 1
    if (!count || (!replaceAll && count !== 1))
      throw new Error(`Matched ${count} occurrences; file unchanged`)
    await requireRegular(path)
    scope.signal.throwIfAborted()
    await writeFile(path, parts.join(replacement))
    await hook(scope, 'Edit', { ...input, new_string: replacement })
    return count
  }
  const current = previous ? previous.then(work, work) : work()
  locks.set(path, current)
  try {
    return await current
  } finally {
    if (locks.get(path) === current) locks.delete(path)
  }
}
