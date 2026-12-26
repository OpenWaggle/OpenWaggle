import { Schema } from '@shared/schema'
import { objectFields, unknownField } from '../../support/object-fields'
import { defineMainNameHelper, hasNodeProcess } from './main-process-ipc'

/** A minimal Chrome DevTools Protocol client for a Node inspector (the Electron main process). */
export interface CdpClient {
  readonly send: (method: string, params?: object) => Promise<unknown>
  /**
   * Calls `fn` in the inspected process with `args` as data (`Runtime.callFunctionOn`) and returns
   * its JSON value. `fn` is sent as its own source, so it may use only its parameters and that
   * process's globals.
   */
  readonly call: <Args extends readonly unknown[]>(
    fn: (...args: Args) => unknown,
    ...args: Args
  ) => Promise<unknown>
  readonly close: () => void
}

const INSPECTOR_POLL_MS = 50

const inspectorTargetSchema = Schema.Struct({ webSocketDebuggerUrl: Schema.String })
/** A CDP message that answers a request: its `id`. */
const cdpResponseSchema = Schema.Struct({ id: Schema.Number })
/** The event `Runtime.enable` sends for each execution context, the main one included. */
const executionContextCreatedSchema = Schema.Struct({
  method: Schema.Literal('Runtime.executionContextCreated'),
  params: Schema.Struct({ context: Schema.Struct({ id: Schema.Number }) }),
})
/** A `Runtime.callFunctionOn` response: the remote object, or the exception it threw. */
const callResponseSchema = Schema.Struct({
  result: Schema.Struct({
    result: unknownField,
    exceptionDetails: unknownField,
  }),
})
const remoteObjectSchema = Schema.Struct({ value: unknownField })

async function inspectorWebSocketUrl(port: number, deadline: number) {
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/json/list`)
      // An inspector still starting can answer with an error status; poll again.
      if (response.ok) {
        const targets: unknown = await response.json()
        const first: unknown = Array.isArray(targets) ? targets[0] : null
        if (Schema.is(inspectorTargetSchema)(first)) return first.webSocketDebuggerUrl
      }
    } catch {
      // The inspector is not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, INSPECTOR_POLL_MS))
  }
  throw new Error(`No Node inspector on port ${String(port)}.`)
}

/**
 * Picks the first V8 execution context that exposes Node's `process` global, waiting until
 * `deadline` for Electron to finish exposing it (an early Windows attach can see an internal
 * bootstrap context before `process` is defined).
 */
export async function selectNodeExecutionContext(input: {
  readonly contextIds: () => readonly number[]
  readonly hasProcess: (executionContextId: number) => Promise<boolean>
  readonly deadline: number
  readonly now?: () => number
  readonly wait?: (ms: number) => Promise<void>
}) {
  const now = input.now ?? Date.now
  const wait = input.wait ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
  do {
    for (const id of input.contextIds()) {
      if (await input.hasProcess(id).catch(() => false)) return id
    }
    if (now() >= input.deadline) break
    await wait(INSPECTOR_POLL_MS)
  } while (now() < input.deadline)
  throw new Error('The inspector reported no Node.js execution context.')
}

export async function connectInspector(port: number, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs
  const socket = new WebSocket(await inspectorWebSocketUrl(port, deadline))
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true })
    socket.addEventListener('error', () => reject(new Error('Inspector connection failed.')), {
      once: true,
    })
  })
  let nextId = 0
  const pending = new Map<number, (value: unknown) => void>()
  const contextIds = new Set<number>()
  socket.addEventListener('message', (event) => {
    const message: unknown = JSON.parse(String(event.data))
    if (Schema.is(executionContextCreatedSchema)(message)) {
      contextIds.add(message.params.context.id)
      return
    }
    if (!Schema.is(cdpResponseSchema)(message)) return
    pending.get(message.id)?.(message)
    pending.delete(message.id)
  })
  const send = (method: string, params: object = {}) =>
    new Promise<unknown>((resolve) => {
      nextId += 1
      pending.set(nextId, resolve)
      socket.send(JSON.stringify({ id: nextId, method, params }))
    })
  const callInContext = async <Args extends readonly unknown[]>(
    executionContextId: number,
    fn: (...args: Args) => unknown,
    ...args: Args
  ) => {
    const response = await send('Runtime.callFunctionOn', {
      functionDeclaration: fn.toString(),
      executionContextId,
      arguments: args.map((value) => ({ value })),
      awaitPromise: true,
      returnByValue: true,
    })
    const result = objectFields(callResponseSchema, response)?.result
    if (result?.exceptionDetails) {
      throw new Error(`Main-process call failed: ${JSON.stringify(result.exceptionDetails)}`)
    }
    return objectFields(remoteObjectSchema, result?.result)?.value
  }
  let executionContextId: number
  try {
    // Enabling Runtime reports the existing contexts before it answers; it is disabled again once
    // the Node main context is found so the inspected process does not stream console calls while
    // it is measured.
    await send('Runtime.enable')
    try {
      executionContextId = await selectNodeExecutionContext({
        contextIds: () => [...contextIds],
        hasProcess: async (id) => (await callInContext(id, hasNodeProcess)) === true,
        deadline,
      })
    } finally {
      await send('Runtime.disable').catch(() => undefined)
    }
    const call = <Args extends readonly unknown[]>(fn: (...args: Args) => unknown, ...args: Args) =>
      callInContext(executionContextId, fn, ...args)
    await call(defineMainNameHelper)
    return { send, call, close: () => socket.close() }
  } catch (error) {
    socket.close()
    throw error
  }
}
