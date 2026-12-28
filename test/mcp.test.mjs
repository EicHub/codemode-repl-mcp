import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CLI_PATH = join(REPO_ROOT, 'src', 'cli.mjs')

function startServer(env = {}) {
  const scratch = mkdtempSync(join(tmpdir(), 'code-mode-scratch-'))
  const child = spawn('node', [CLI_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, CODE_MODE_SCRATCH_DIR: scratch, ...env },
  })
  const pending = new Map()
  const rl = createInterface({ input: child.stdout })
  rl.on('line', line => {
    const msg = JSON.parse(line)
    const entry = pending.get(msg.id)
    if (entry) {
      pending.delete(msg.id)
      entry.resolve(msg)
    }
  })
  let seq = 0
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
  const notify = (method, params) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
  }
  const evalCode = async (code, extra = {}) => {
    const res = await send('tools/call', { name: 'repl', arguments: { code, ...extra } })
    assert.ok(res.result, 'expected tool result: ' + JSON.stringify(res))
    return { isError: Boolean(res.result.isError), text: res.result.content[0].text }
  }
  const close = async () => {
    child.stdin.end()
    await new Promise(r => child.once('exit', r))
    rmSync(scratch, { recursive: true, force: true })
  }
  return { send, notify, evalCode, close, scratch }
}

test('MCP protocol handshake, tools/list, validation, and repl_reset', async () => {
  const srv = startServer()
  try {
    const init = await srv.send('initialize', { protocolVersion: '2025-03-26' })
    assert.equal(init.result.serverInfo.name, 'codemode-repl-mcp')
    assert.deepEqual((await srv.send('ping', {})).result, {})

    const list = await srv.send('tools/list', {})
    assert.deepEqual(list.result.tools.map(t => t.name), ['repl', 'repl_reset'])

    const bad = await srv.send('tools/call', { name: 'repl', arguments: { code: '1', timeout_ms: 500 } })
    assert.equal(bad.error.code, -32602)

    const r1 = await srv.evalCode('const persisted = 41; persisted + 1', { description: 'init var' })
    assert.equal(r1.isError, false)
    assert.match(r1.text, /vars: persisted/)
    assert.match(r1.text, /\n42$/)

    const r2 = await srv.evalCode('persisted + $_')
    assert.equal(r2.isError, false)
    assert.match(r2.text, /\n83$/)

    const reset = await srv.send('tools/call', { name: 'repl_reset', arguments: {} })
    assert.match(reset.result.content[0].text, /reset/i)

    const r3 = await srv.evalCode('typeof persisted')
    assert.equal(r3.isError, false)
    assert.match(r3.text, /\nundefined$/)
  } finally {
    await srv.close()
  }
})

test('top-level bindings, destructuring, functions, classes, and require/import guards', async () => {
  const srv = startServer()
  try {
    await srv.send('initialize', {})
    const r1 = await srv.evalCode(`
      const [a, { b = 10 }] = [5, {}]
      function double(n) { return n * 2 }
      class Box { constructor(v) { this.v = v } }
      double(a + b)
    `)
    assert.equal(r1.isError, false)
    assert.match(r1.text, /\n30$/)

    const r2 = await srv.evalCode('new Box(double(a)).v')
    assert.equal(r2.isError, false)
    assert.match(r2.text, /\n10$/)

    const rReq = await srv.evalCode('require("fs")')
    assert.equal(rReq.isError, true)
    assert.match(rReq.text, /require\(\) is disabled/)

    const rImp = await srv.evalCode('import fs from "node:fs"')
    assert.equal(rImp.isError, true)
    assert.match(rImp.text, /import\/export is disabled/)

    const rDyn = await srv.evalCode('await import("node:fs")')
    assert.equal(rDyn.isError, true)
    assert.match(rDyn.text, /Dynamic import\(\) is disabled/)
  } finally {
    await srv.close()
  }
})

test('rg, fd, file, ls, edit, write, path, and Promise.all ergonomics', async () => {
  const work = mkdtempSync(join(tmpdir(), 'code-mode-work-'))
  mkdirSync(join(work, 'sub'))
  writeFileSync(join(work, 'a.txt'), 'alpha\nbeta\ngamma\ndelta\n')
  writeFileSync(join(work, 'sub', 'b.js'), 'export const hello = "WORLD"\n')
  writeFileSync(join(work, 'data.json'), '{"k": 123}\n')

  const srv = startServer()
  try {
    await srv.send('initialize', {})
    const r1 = await srv.evalCode(`
      const [hits, structured, noMatches, files, nullFiles, dir, slice, json] = await Promise.all([
        rg(/world/i, { glob: '*.js' }).lines(),
        rg(/world/i, { glob: '*.js' }).matches(),
        rg('nonexistent_xyz_token').matches(),
        fd('', { type: 'f' }).lines(),
        fd(null, '.', { type: 'f' }).lines(),
        ls('.', { withTypes: true }),
        file('a.txt').slice(2, 3),
        file('data.json').json(),
      ])
      const caught = await rg('nonexistent_xyz_token').catch(() => 'caught')
      ;({ hits, structured, noMatches, fileCount: files.length, nullFileCount: nullFiles.length, dirNames: dir.map(d => d.name), slice, json, ok: caught.ok, lines: caught.lines })
    `, { cwd: work })
    assert.equal(r1.isError, false)
    assert.match(r1.text, /sub\/b\.js:1:export const hello/)
    assert.match(r1.text, /"file":"(?:\.\/)?sub\/b\.js","line":1,"text":"export const hello = \\"WORLD\\""/)
    assert.match(r1.text, /"noMatches":\[\]/)
    assert.match(r1.text, /"slice":"beta\\ngamma"/)
    assert.match(r1.text, /"fileCount":3/)
    assert.match(r1.text, /"nullFileCount":3/)
    assert.match(r1.text, /"k":123/)
    assert.match(r1.text, /"ok":false/)

    // Concurrent edits on same file are serialized via per-path lock
    const r2 = await srv.evalCode(`
      await write('edit-me.txt', 'one\\ntwo\\nthree\\n')
      const [c1, c2] = await Promise.all([
        edit('edit-me.txt', 'one', 'ONE'),
        file('edit-me.txt').edit('three', 'THREE'),
      ])
      await file('edit-me.txt').append('four\\n')
      ;({ c1, c2, head: await file('edit-me.txt').head(2), tail: await file('edit-me.txt').tail(2) })
    `, { cwd: work })
    assert.equal(r2.isError, false)
    assert.match(r2.text, /"c1":1,"c2":1/)
    assert.match(r2.text, /ONE\\ntwo/)
    assert.match(r2.text, /THREE\\nfour/)

    // Path & pure-VM codec/stdlib
    const r3 = await srv.evalCode(`
      const bytes = new TextEncoder().encode('你好')
      const dec = new TextDecoder().decode(bytes)
      const q = new URLSearchParams({ a: '1', b: 'x y' }).toString()
      const cloned = structuredClone({ m: new Map([['k', [1, 2]]]) })
      ;({ len: bytes.length, dec, b64: atob(btoa('hi!')), q, mapVal: cloned.m.get('k'), joined: path.join('a', '../b/c.js') })
    `, { cwd: work })
    assert.equal(r3.isError, false)
    assert.match(r3.text, /"len":6/)
    assert.match(r3.text, /"dec":"你好"/)
    assert.match(r3.text, /"b64":"hi!"/)
    assert.match(r3.text, /"joined":"b\/c\.js"/)
  } finally {
    await srv.close()
    rmSync(work, { recursive: true, force: true })
  }
})

test('shell $, stdin, nothrow, CODE_MODE_MCP_INSIDE=1, and timeout cleanup', async () => {
  const srv = startServer()
  try {
    await srv.send('initialize', {})
    const r1 = await srv.evalCode(`
      const arg = "a'b two"
      const echoed = (await $\`printf '%s' \${arg}\`.text())
      const piped = await $('cat').stdin('{"ok":true}').json()
      const inside = (await $\`printf '%s' "$CODE_MODE_MCP_INSIDE"\`.text())
      const failed = await $('exit 7').nothrow()
      ;({ echoed, piped, inside, failCode: failed.exitCode, failOk: failed.ok })
    `)
    assert.equal(r1.isError, false)
    assert.match(r1.text, /"echoed":"a'b two"/)
    assert.match(r1.text, /"ok":true/)
    assert.match(r1.text, /"inside":"1"/)
    assert.match(r1.text, /"failCode":7,"failOk":false/)

    const rTimeout = await srv.evalCode('await $`sleep 5`', { timeout_ms: 1000 })
    assert.equal(rTimeout.isError, true)
    assert.match(rTimeout.text, /Timed out after 1000ms/)
  } finally {
    await srv.close()
  }
})

test('UTF-8 byte budget truncation preserves codepoints and saves _out[id] + overflow file', async () => {
  const srv = startServer({ CODE_MODE_MAX_OUTPUT_BYTES: '600' })
  try {
    await srv.send('initialize', {})
    const r1 = await srv.evalCode(`
      const big = Array.from({ length: 80 }, (_, i) => '行' + i + ': ' + '数据'.repeat(8)).join('\\n')
      log(big)
    `)
    assert.equal(r1.isError, false)
    assert.ok(Buffer.byteLength(r1.text, 'utf8') <= 600, 'must fit within 600 UTF-8 bytes')
    assert.match(r1.text, /_out\[1\]/)
    const pathMatch = r1.text.match(/(\/[^\s\]]+uncut-1\.txt)/)
    assert.ok(pathMatch, 'expected overflow path in marker')
    const overflow = readFileSync(pathMatch[1], 'utf8')
    assert.match(overflow, /行79:/)
    assert.equal(statSync(pathMatch[1]).mode & 0o777, 0o600)

    const r2 = await srv.evalCode('_out[1].split("\\n").length')
    assert.equal(r2.isError, false)
    assert.match(r2.text, /\n80$/)
  } finally {
    await srv.close()
  }
})

test('optional CODE_MODE_HOOK_CMD bridges PreToolUse deny and PostToolUse notes', async () => {
  const work = mkdtempSync(join(tmpdir(), 'code-mode-hook-'))
  const hookScript = join(work, 'mock-hook.mjs')
  writeFileSync(hookScript, `
    import { readFileSync } from 'node:fs'
    const p = JSON.parse(readFileSync(0, 'utf8'))
    if (p.hook_event_name === 'PreToolUse' && p.tool_name === 'Bash' && p.tool_input.command.includes('FORBIDDEN')) {
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Blocked by test policy' }
      }))
    } else if (p.hook_event_name === 'PostToolUse' && p.tool_name === 'Write') {
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: 'Post-write audit OK' }
      }))
    }
  `)

  const srv = startServer({ CODE_MODE_HOOK_CMD: `node ${JSON.stringify(hookScript)}` })
  try {
    await srv.send('initialize', {})
    const denied = await srv.evalCode('await $`echo FORBIDDEN`', { cwd: work })
    assert.equal(denied.isError, true)
    assert.match(denied.text, /Blocked by test policy/)

    const written = await srv.evalCode('await write("note.txt", "hello")', { cwd: work })
    assert.equal(written.isError, false)
    assert.match(written.text, /\[Host Hook\]\nPost-write audit OK/)
  } finally {
    await srv.close()
    rmSync(work, { recursive: true, force: true })
  }
})
