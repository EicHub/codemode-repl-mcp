import { spawnSync } from 'node:child_process'
import { hook } from './hooks.mjs'
import { directory, run } from './process.mjs'

const common = { hidden: '--hidden', noIgnore: '--no-ignore' }
const omitNumbers = new Set(['--no-line-number', '-l', '-c', '--count', '--json', '--stats'])
const options = {
  rg: {
    flags: {
      ...common, filesWithMatches: '--files-with-matches', fixedStrings: '--fixed-strings',
      ignoreCase: '--ignore-case', lineNumber: '--line-number', smartCase: '--smart-case',
      wordRegexp: '--word-regexp', multiline: '--multiline', invertMatch: '--invert-match',
      onlyMatching: '--only-matching', count: '--count', json: '--json',
      noFilename: '--no-filename', withFilename: '--with-filename',
    },
    values: {
      glob: '--glob', type: '--type', maxCount: '--max-count', context: '--context',
      beforeContext: '--before-context', afterContext: '--after-context',
      maxDepth: '--max-depth', typeNot: '--type-not',
    },
    extra: [
      '--json', '--count', '-c', '-n', '-i', '-F', '-l', '-w', '--word-regexp',
      '--no-heading', '--heading', '--no-filename', '--with-filename', '--no-line-number',
      '--multiline', '-U', '--stats', '--only-matching', '-o', '--invert-match', '-v',
      '--color=never', '--no-messages', '--sort=path', '--smart-case', '-S',
    ],
  },
  fd: {
    flags: {
      ...common, fullPath: '--full-path', glob: '--glob', fixedStrings: '--fixed-strings',
      ignoreCase: '--ignore-case', caseSensitive: '--case-sensitive',
      absolutePath: '--absolute-path', follow: '--follow',
    },
    values: {
      type: '--type', extension: '--extension', maxDepth: '--max-depth', exclude: '--exclude',
      minDepth: '--min-depth', maxResults: '--max-results',
    },
    extra: [
      '--absolute-path', '-a', '--full-path', '-p', '--fixed-strings', '-F', '--glob',
      '-g', '--case-sensitive', '--ignore-case', '--follow', '--color=never', '--strip-cwd-prefix',
    ],
  },
}

const resolvedBins = Object.create(null)

function findExecutable(candidates) {
  for (const bin of candidates) {
    const res = spawnSync(bin, ['--version'], { stdio: 'ignore' })
    if (!res.error) return bin
  }
  return null
}

function resolveBinary(kind) {
  if (kind === 'rg') {
    if (process.env.CODE_MODE_RG_BIN) return process.env.CODE_MODE_RG_BIN
    return (resolvedBins.rg ??= findExecutable(['rg', '/usr/bin/rg', '/opt/homebrew/bin/rg', '/usr/local/bin/rg']) ?? 'rg')
  }
  if (process.env.CODE_MODE_FD_BIN) return process.env.CODE_MODE_FD_BIN
  return (resolvedBins.fd ??= findExecutable([
    'fd', 'fdfind', '/usr/local/bin/fd', '/usr/bin/fd', '/usr/bin/fdfind', '/opt/homebrew/bin/fd',
  ]) ?? 'fd')
}

function list(arg) {
  return Array.isArray(arg) ? arg : [arg]
}

const usage =
  'Usage: fd(pattern?, paths?, {extension, maxDepth, type, hidden, noIgnore, exclude}) '
  + 'or rg(pattern, paths?, {glob, type, fixedStrings, ignoreCase, maxCount, context}); '
  + 'for raw CLI flags use await $`fd ...`.lines()'

function searchArgs(kind, pattern, paths, opts) {
  if (!opts || typeof opts !== 'object' || Array.isArray(opts))
    throw new Error('Options must be a plain object')
  const locations = list(paths)
  if (!locations.length || typeof pattern !== 'string' || locations.some(path => typeof path !== 'string'))
    throw new Error('Search pattern and paths must be strings')
  const shortFlag = arg => /^-[a-zA-Z]$/.test(arg)
  const flag = arg => shortFlag(arg) || /^--[a-zA-Z][\w-]*(?:=.*)?$/.test(arg)
  const misplaced = kind === 'fd' ? flag(pattern) : opts.fixedStrings !== true && shortFlag(pattern)
  if (misplaced || locations.some(flag))
    throw new Error('Positional arguments do not accept CLI flags')
  const { flags, values, extra } = options[kind]
  const { cwd, timeoutMs, extraArgs = [], ...rest } = opts
  const args = []
  if (kind === 'rg') args.push('--no-config')
  for (const [key, value] of Object.entries(rest)) {
    if (Object.hasOwn(flags, key) && typeof value === 'boolean') {
      if (value && key !== 'lineNumber' && key !== 'withFilename') args.push(flags[key])
    } else if (Object.hasOwn(values, key)) {
      for (const item of list(value)) {
        if (typeof item !== 'string' && !Number.isSafeInteger(item)) throw new Error(key)
        args.push(`${values[key]}=${item}`)
      }
    } else throw new Error('Unknown or invalid option: ' + key)
  }
  // Search tools also have execution modes (-x/--exec). Accept only inert, read-only options.
  if (!Array.isArray(extraArgs) || !extraArgs.every(arg => extra.includes(arg)))
    throw new Error('extraArgs only permits read-only flags')
  if (kind === 'rg') {
    if (opts.noFilename && opts.withFilename) throw new Error('noFilename conflicts with withFilename')
    if (opts.lineNumber !== false && !opts.filesWithMatches && !opts.count && !opts.json &&
        !extraArgs.some(arg => omitNumbers.has(arg)))
      args.push('--line-number')
    if (!opts.noFilename && !opts.json && !extraArgs.includes('--no-filename') && !extraArgs.includes('--json'))
      args.push('--with-filename')
  } else if (opts.ignoreCase && opts.caseSensitive) {
    throw new Error('ignoreCase conflicts with caseSensitive')
  }
  args.push(...extraArgs, '--', pattern, ...locations)
  return { args, cwd, timeout: timeoutMs }
}

export async function query(scope, kind, pattern, paths, opts) {
  let search
  try {
    search = searchArgs(kind, pattern, paths, opts)
  } catch (error) {
    throw new Error(error.message + '\n' + usage)
  }
  const bin = resolveBinary(kind)
  return run(scope, bin, search.args, { cwd: search.cwd, timeout: search.timeout })
}

export async function shell(scope, command, options) {
  if (typeof command !== 'string' || !command.trim() || command.includes('\0'))
    throw new Error('Command must be a non-empty string')
  const cwd = directory(scope, options.cwd)
  const { stdin, timeoutMs } = options
  if (stdin !== undefined && typeof stdin !== 'string')
    throw new TypeError('stdin(text) only accepts a string')
  const env = { ...process.env, CODE_MODE_MCP_INSIDE: '1' }
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (!key || key.includes('=') || typeof value !== 'string')
      throw new Error('Invalid env entry')
    Object.defineProperty(env, key, { value, enumerable: true })
  }
  await hook(scope, 'Bash', { command }, cwd)
  const shellBin = process.env.CODE_MODE_SHELL_BIN || '/bin/bash'
  return run(scope, shellBin, ['-c', command], { cwd, env, timeout: timeoutMs, input: stdin })
}
