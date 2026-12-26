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

function remainingMs(deadline: number) {
  return Math.max(0, deadline - Date.now())
}

function waitForSocketOpen(socket: WebSocket, deadline: number) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close()
      reject(new Error('Timed out opening the Node inspector socket.'))
    }, remainingMs(deadline))
    const finish = (callback: () => void) => {
      clearTimeout(timer)
      callback()
    }
    socket.addEventListener('open', () => finish(resolve), { once: true })
    socket.addEventListener(
      'error',
      () => finish(() => reject(new Error('Inspector connection failed.'))),
      { once: true },
    )
    socket.addEventListener(
      'close',
      () => finish(() => reject(new Error('Inspector connection closed before opening.'))),
      { once: true },
    )
  })
}

export interface InspectorSocketLike {
  readonly readyState: number
  readonly send: (data: string) => void
  readonly close: () => void
  readonly addEventListener: (
    type: string,
    listener: (event: { readonly data?: unknown }) => void,
  ) => void
}

/** Wraps an open inspector socket so closed, errored or timed-out CDP requests reject promptly. */
export function createInspectorTransport(socket: InspectorSocketLike) {
  let nextId = 0
  let closed = false
  const pending = new Map<
    number,
    { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }
  >()
  const contextIds = new Set<number>()
  const rejectPending = (message: string) => {
    closed = true
    const error = new Error(message)
    for (const waiter of pending.values()) waiter.reject(error)
    pending.clear()
  }
  socket.addEventListener('close', () => rejectPending('Inspector connection closed.'))
  socket.addEventListener('error', () => rejectPending('Inspector connection failed.'))
  socket.addEventListener('message', (event) => {
    const message: unknown = JSON.parse(String(event.data))
    if (Schema.is(executionContextCreatedSchema)(message)) {
      contextIds.add(message.params.context.id)
      return
    }
    if (!Schema.is(cdpResponseSchema)(message)) return
    pending.get(message.id)?.resolve(message)
    pending.delete(message.id)
  })
  const send = (method: string, params: object = {}, requestDeadline?: number) =>
    new Promise<unknown>((resolve, reject) => {
      if (closed || socket.readyState !== WebSocket.OPEN) {
        reject(new Error('Inspector connection closed.'))
        return
      }
      nextId += 1
      const id = nextId
      const timer =
        requestDeadline === undefined
          ? undefined
          : setTimeout(() => {
              pending.delete(id)
              reject(new Error(`Inspector request ${method} timed out.`))
            }, remainingMs(requestDeadline))
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      try {
        socket.send(JSON.stringify({ id, method, params }))
      } catch (error) {
        clearTimeout(timer)
        pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  return { send, contextIds: () => [...contextIds] }
}

export async function connectInspector(port: number, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs
  const socket = new WebSocket(await inspectorWebSocketUrl(port, deadline))
  await waitForSocketOpen(socket, deadline)
  const transport = createInspectorTransport(socket)
  const callInContext = async <Args extends readonly unknown[]>(
    executionContextId: number,
    requestDeadline: number | undefined,
    fn: (...args: Args) => unknown,
    ...args: Args
  ) => {
    const response = await transport.send(
      'Runtime.callFunctionOn',
      {
        functionDeclaration: fn.toString(),
        executionContextId,
        arguments: args.map((value) => ({ value })),
        awaitPromise: true,
        returnByValue: true,
      },
      requestDeadline,
    )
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
    await transport.send('Runtime.enable', {}, deadline)
    try {
      executionContextId = await selectNodeExecutionContext({
        contextIds: transport.contextIds,
        hasProcess: async (id) => (await callInContext(id, deadline, hasNodeProcess)) === true,
        deadline,
      })
    } finally {
      await transport.send('Runtime.disable', {}, deadline).catch(() => undefined)
    }
    const call = <Args extends readonly unknown[]>(fn: (...args: Args) => unknown, ...args: Args) =>
      callInContext(executionContextId, undefined, fn, ...args)
    await callInContext(executionContextId, deadline, defineMainNameHelper)
    return {
      send: (method: string, params?: object) => transport.send(method, params),
      call,
      close: () => socket.close(),
    }
  } catch (error) {
    socket.close()
    throw error
  }
}
