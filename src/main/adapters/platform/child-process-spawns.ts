/**
 * The child processes this process starts, as Node announces them on its `child_process`
 * diagnostics channel (ADR 0089). The channel speaks while `spawn` runs, in the async context of
 * the code that called it, so an `AsyncContext` the caller set is readable from `onCreate`. Bun
 * announces nothing: the Session Host runs on Node.
 */
import { subscribe, unsubscribe } from 'node:diagnostics_channel'

const CHILD_PROCESS_CHANNEL = 'child_process'

/** The announced process: once it has started, its id. */
function spawningChildProcess(message: unknown) {
  if (typeof message !== 'object' || message === null || !('process' in message)) return null
  const child: unknown = message.process
  if (typeof child !== 'object' || child === null || !('once' in child)) return null
  const { once } = child
  if (typeof once !== 'function') return null
  return {
    onSpawn: (listener: () => void) => {
      Reflect.apply(once, child, ['spawn', listener])
    },
    pid: () => {
      const pid: unknown = Reflect.get(child, 'pid')
      return typeof pid === 'number' ? pid : undefined
    },
  }
}

/**
 * Calls `onCreate` as each child process is created, inside the `spawn` call that creates it. It
 * answers a receiver for the process id, which is called once the process has started, or
 * undefined to ignore the process. Returns the stop of the watch.
 */
export function watchChildProcessSpawns(onCreate: () => ((pid: number) => void) | undefined) {
  const listener = (message: unknown) => {
    const child = spawningChildProcess(message)
    if (!child) return
    const receivePid = onCreate()
    if (!receivePid) return
    // The id is set once `spawn` returns; a process that fails to start emits no 'spawn'.
    child.onSpawn(() => {
      const pid = child.pid()
      if (pid !== undefined) receivePid(pid)
    })
  }
  subscribe(CHILD_PROCESS_CHANNEL, listener)
  return () => {
    unsubscribe(CHILD_PROCESS_CHANNEL, listener)
  }
}
