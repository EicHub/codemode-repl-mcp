// Compiled inside the evaluator. Only the current directory string changes per turn.
export function createPath(cwd) {
  function check(value) {
    if (typeof value !== 'string') throw new TypeError('Path must be a string')
    return value
  }
  const isAbsolute = value => check(value).startsWith('/')
  function normalize(value) {
    const absolute = isAbsolute(value)
    const parts = []
    for (const part of value.split('/')) {
      if (!part || part === '.') continue
      if (part !== '..') parts.push(part)
      else if (parts.length && parts.at(-1) !== '..') parts.pop()
      else if (!absolute) parts.push(part)
    }
    if (absolute && !parts.length) return '/'
    const result = parts.join('/') || '.'
    return (absolute ? '/' : '') + result + (value.endsWith('/') ? '/' : '')
  }
  function join(...parts) {
    return normalize(parts.map(check).filter(Boolean).join('/'))
  }
  function resolve(...parts) {
    let value = ''
    for (let i = parts.length - 1; i >= 0; i--) {
      if (!check(parts[i])) continue
      value = parts[i] + '/' + value
      if (isAbsolute(value)) break
    }
    if (!isAbsolute(value)) value = cwd() + '/' + value
    const result = normalize(value)
    return result === '/' ? result : result.slice(0, -1)
  }
  function relative(from, to) {
    const left = resolve(from).split('/').filter(Boolean)
    const right = resolve(to).split('/').filter(Boolean)
    let shared = 0
    while (shared < left.length && left[shared] === right[shared]) shared++
    return [...Array(left.length - shared).fill('..'), ...right.slice(shared)].join('/')
  }
  function split(value) {
    let end = check(value).length
    while (end && value[end - 1] === '/') end--
    const start = end ? value.lastIndexOf('/', end - 1) + 1 : 0
    return { start, base: value.slice(start, end) }
  }
  function dirname(value) {
    const { start } = split(value)
    if (start === 2 && isAbsolute(value)) return '//'
    return start > 1 ? value.slice(0, start - 1) : isAbsolute(value) ? '/' : '.'
  }
  function basename(value, suffix = '') {
    const { start, base } = split(value)
    if (!check(suffix) || suffix.length > value.length) return base
    if (value === suffix) return ''
    // Node keeps trailing separators when only part of the suffix matched
    // before the start of the component (including an all-separator path).
    if (suffix.length > base.length && suffix.endsWith(base)) return value.slice(start)
    return suffix !== base && base.endsWith(suffix) ? base.slice(0, -suffix.length) : base
  }
  function extension(base) {
    const dot = base.lastIndexOf('.')
    return dot > 0 && base !== '..' ? base.slice(dot) : ''
  }
  function parse(value) {
    const { start, base } = split(value)
    const root = isAbsolute(value) ? '/' : ''
    const dir = start > 1 ? value.slice(0, start - 1) : root
    const ext = start === 1 && base === '..' ? '.' : extension(base)
    return { root, dir, base, ext, name: base.slice(0, base.length - ext.length) }
  }
  function format(parts) {
    if (!parts || typeof parts !== 'object' || Array.isArray(parts))
      throw new TypeError('path.format expects a path object')
    const dir = parts.dir || parts.root
    const ext = parts.ext
    const base = parts.base || (parts.name || '') + (!ext || ext[0] === '.' ? ext || '' : '.' + ext)
    if (!dir) return base
    return dir === parts.root ? dir + base : dir + '/' + base
  }
  const path = {
    sep: '/', delimiter: ':', join, resolve, relative, normalize, isAbsolute, dirname,
    basename, extname: value => extension(basename(value)), parse, format,
  }
  path.posix = path
  return path
}
