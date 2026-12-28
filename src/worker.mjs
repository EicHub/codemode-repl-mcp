import vm from 'node:vm'
import { parentPort } from 'node:worker_threads'
import { setImmediate } from 'node:timers/promises'
import { transform } from './transform.mjs'
import { install } from './globals.mjs'
import { createPath } from './path.mjs'
import { createCodec } from './codec.mjs'
import { createStdlib } from './stdlib.mjs'

const context = vm.createContext(Object.create(null), {
  codeGeneration: { strings: false, wasm: false },
})
const pending = new Set()
let idle
let complete
process.on('unhandledRejection', reason => {
  let detail
  try {
    detail = String(reason)
  } catch {
    detail = 'Unable to format rejection reason'
  }
  parentPort.postMessage({ log: '[unhandledRejection] ' + detail })
})
const bootstrap = `send => (${install})(send, ${createPath}, ${createCodec}, ${createStdlib})`
const bridge = vm.runInContext(bootstrap, context)(frame => {
  if (typeof frame !== 'string') return
  const data = JSON.parse(frame)
  if (data.done === true) {
    complete(data)
  } else if (typeof data.log === 'string') {
    parentPort.postMessage({ log: data.log })
  } else {
    pending.add(data.id)
    parentPort.postMessage({ request: data })
  }
})

async function evaluate(code) {
  let result, error
  try {
    const script = new vm.Script(transform(code))
    // Await only our own promise. Never hand host resolve/reject functions
    // to a thenable or a Promise prototype belonging to the evaluator.
    const completion = new Promise(resolve => { complete = resolve })
    void bridge.finish(script.runInContext(context))
    const outcome = await completion
    result = outcome.result
    error = outcome.error
  } catch (e) {
    error = String(e)
  }
  // Do not advance the queue with outstanding writes or callbacks from this turn.
  // Node emits unhandledRejection after this turn's microtasks, including
  // rejected promises that did not initiate a host request.
  do {
    if (pending.size) await new Promise(resolve => { idle = resolve })
    await setImmediate()
  } while (pending.size)
  parentPort.postMessage({ done: true, result, error, radar: bridge.radar() })
}

parentPort.on('message', message => {
  if (message.code !== undefined) {
    bridge.setCwd(message.cwd)
    void evaluate(message.code)
  } else if (message.store) {
    context._out[message.store] = message.text
  } else if (message.cancel) {
    for (const id of pending) bridge.receive(JSON.stringify({ id, error: message.cancel }))
    pending.clear()
    idle?.()
  } else if (pending.delete(message.id)) {
    // A cancelled request may still report its eventual host result.
    bridge.receive(JSON.stringify(message))
    if (!pending.size) idle?.()
  }
})
transform('1')
parentPort.postMessage({ ready: true })
