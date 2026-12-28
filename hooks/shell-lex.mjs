// Zero-dependency POSIX shell lexer for PreToolUse command inspection.
// Strips heredoc bodies, respects single/double quotes and backslash escapes,
// and yields pipeline/command stage head words cleanly.

const CONNECTORS = new Set(['&&', '||', ';', '&', '\n'])
const PIPES = new Set(['|', '|&'])
const PARENS = new Set(['(', ')'])
const REDIRECT_OPS = new Set(['>', '>>', '>|', '<', '<<', '<<-', '<<<', '<>', '<&', '>&', '&>', '&>>'])

const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/

export function stripHeredocs(script) {
  const lines = script.split(/\r?\n/)
  const out = []
  const pending = []

  for (const line of lines) {
    if (pending.length) {
      const { delimiter, stripTabs } = pending[0]
      const candidate = stripTabs ? line.replace(/^\t+/, '') : line
      if (candidate === delimiter) pending.shift()
      continue
    }
    out.push(line)
    // Scan outside quotes for heredoc operators (<< or <<-), ignoring <<< here-strings.
    let quote = null
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (quote === "'") {
        if (ch === "'") quote = null
        continue
      }
      if (quote === '"') {
        if (ch === '\\') { i++; continue }
        if (ch === '"') quote = null
        continue
      }
      if (ch === '\\') { i++; continue }
      if (ch === "'" || ch === '"') { quote = ch; continue }
      if (ch === '#') break
      if (ch === '<' && line[i + 1] === '<' && line[i + 2] !== '<') {
        let j = i + 2
        const stripTabs = line[j] === '-'
        if (stripTabs) j++
        while (j < line.length && (line[j] === ' ' || line[j] === '\t')) j++
        let delim = ''
        while (j < line.length && !/[\s;|&<>()]/.test(line[j])) {
          if (line[j] === "'" || line[j] === '"') {
            const q = line[j++]
            while (j < line.length && line[j] !== q) delim += line[j++]
            if (j < line.length) j++
          } else if (line[j] === '\\' && j + 1 < line.length) {
            delim += line[++j]
            j++
          } else {
            delim += line[j++]
          }
        }
        if (delim) pending.push({ delimiter: delim, stripTabs })
        i = j - 1
      }
    }
  }
  return out.join('\n')
}

export function tokenize(script) {
  const tokens = []
  let i = 0
  const n = script.length

  while (i < n) {
    const ch = script[i]
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++
      continue
    }
    if (ch === '#') {
      while (i < n && script[i] !== '\n') i++
      continue
    }
    if (ch === '\n') {
      tokens.push({ kind: 'op', value: '\n' })
      i++
      continue
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ kind: 'op', value: ch })
      i++
      continue
    }
    // Check 3-char, 2-char, 1-char operators
    const three = script.slice(i, i + 3)
    if (three === '<<-' || three === '<<<' || three === '&>>') {
      tokens.push({ kind: 'op', value: three })
      i += 3
      continue
    }
    const two = script.slice(i, i + 2)
    if (two === '&&' || two === '||' || two === '|&' || two === '>>' || two === '<<' ||
        two === '>|' || two === '<>' || two === '<&' || two === '>&' || two === '&>') {
      tokens.push({ kind: 'op', value: two })
      i += 2
      continue
    }
    if (ch === ';' || ch === '&' || ch === '|' || ch === '<' || ch === '>') {
      tokens.push({ kind: 'op', value: ch })
      i++
      continue
    }

    // Parse a word (possibly containing quoted segments or fd-prefixed redirects like 2>&1)
    let word = ''
    let rawStart = i
    while (i < n) {
      const c = script[i]
      if (/[\s;|&<>()]/.test(c)) break
      if (c === "'") {
        i++
        const start = i
        while (i < n && script[i] !== "'") i++
        if (i >= n) throw new SyntaxError('Unterminated single quote')
        word += script.slice(start, i)
        i++
      } else if (c === '"') {
        i++
        while (i < n && script[i] !== '"') {
          if (script[i] === '\\' && i + 1 < n) {
            const next = script[i + 1]
            if (next === '"' || next === '\\' || next === '$' || next === '`' || next === '\n') {
              if (next !== '\n') word += next
              i += 2
              continue
            }
          }
          word += script[i++]
        }
        if (i >= n) throw new SyntaxError('Unterminated double quote')
        i++
      } else if (c === '\\') {
        i++
        if (i < n) {
          if (script[i] !== '\n') word += script[i]
          i++
        }
      } else {
        word += c
        i++
      }
    }

    // Detect numeric fd prefix immediately before a redirection (e.g. `2>` / `1>&2`)
    const raw = script.slice(rawStart, i)
    if (/^\d+$/.test(raw) && i < n && (script[i] === '>' || script[i] === '<')) {
      continue
    }
    tokens.push({ kind: 'word', value: word })
  }

  return tokens
}

export function* pipelineHeads(script) {
  let stage = []
  let downstream = false
  let redirect = false

  for (const { kind, value } of tokenize(stripHeredocs(script))) {
    if (kind === 'word') {
      if (!redirect) stage.push(value)
      redirect = false
    } else if (PARENS.has(value)) {
      continue
    } else if (REDIRECT_OPS.has(value)) {
      redirect = true
    } else if (value === '\n' && stage.length === 0) {
      continue
    } else if (CONNECTORS.has(value) || PIPES.has(value)) {
      if (stage.length && !downstream) yield stage
      stage = []
      downstream = PIPES.has(value)
      redirect = false
    }
  }
  if (stage.length && !downstream) yield stage
}

const WRAPPER_WORDS = new Set(['time', 'nohup', 'command', 'builtin', 'exec', '!'])

/**
 * Strip leading VAR=val assignments, `env` flags, and shell wrappers to return
 * the effective command words (starting with the command name).
 */
export function commandWords(stage) {
  let i = 0
  while (i < stage.length) {
    const w = stage[i]
    if (ENV_ASSIGN.test(w)) {
      i++
      continue
    }
    if (w === 'env') {
      i++
      while (i < stage.length && (stage[i].startsWith('-') || ENV_ASSIGN.test(stage[i]))) {
        if ((stage[i] === '-u' || stage[i] === '-C') && i + 1 < stage.length) i += 2
        else i++
      }
      continue
    }
    if (WRAPPER_WORDS.has(w)) {
      i++
      continue
    }
    break
  }
  return stage.slice(i)
}
