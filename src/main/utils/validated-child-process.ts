import type { ChildScriptProcess } from '../adapters/process-entries/child-script-launcher'

export function waitForChildExit(child: ChildScriptProcess) {
  return new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
}

function exitBeforeMarkerError(
  label: string,
  expected: string,
  code: number | NodeJS.Signals | null,
) {
  return new Error(`${label} exited before ${expected} (${code}).`)
}

function consumeLineMarker(lines: string[], expected: string) {
  const index = lines.indexOf(expected)
  if (index === -1) return false
  lines.splice(0, index + 1)
  return true
}

/**
 * Tracks newline-delimited protocol markers emitted by a validated child script from spawn so a
 * caller that validates asynchronously before waiting never misses an early marker, exit or spawn
 * error.
 */
export function createValidatedChildMarkers(child: ChildScriptProcess, label: string) {
  let remainder = ''
  const lines: string[] = []
  let closed = false
  let closeCode: number | null = null
  let closeSignal: NodeJS.Signals | null = null
  let childError: Error | undefined
  let pending:
    | {
        readonly expected: string
        readonly resolve: () => void
        readonly reject: (error: Error) => void
      }
    | undefined

  const settlePending = () => {
    if (!pending) return
    if (consumeLineMarker(lines, pending.expected)) {
      const { resolve } = pending
      pending = undefined
      resolve()
      return
    }
    if (childError !== undefined) {
      const { reject } = pending
      pending = undefined
      reject(childError)
      return
    }
    if (closed) {
      const { expected, reject } = pending
      pending = undefined
      reject(exitBeforeMarkerError(label, expected, closeCode ?? closeSignal))
    }
  }

  const onData = (chunk: Buffer | string) => {
    const parts = `${remainder}${chunk.toString()}`.split('\n')
    remainder = parts.pop() ?? ''
    lines.push(...parts)
    settlePending()
  }

  const onError = (error: Error) => {
    childError = error
    child.stdout?.off('data', onData)
    child.off('close', onClose)
    settlePending()
  }

  const onClose = (code: number | null, signal: NodeJS.Signals | null) => {
    closed = true
    closeCode = code
    closeSignal = signal
    child.stdout?.off('data', onData)
    child.off('error', onError)
    settlePending()
  }

  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', onData)
  child.once('error', onError)
  child.once('close', onClose)

  return {
    waitFor(expected: string) {
      if (consumeLineMarker(lines, expected)) return Promise.resolve()
      if (childError !== undefined) return Promise.reject(childError)
      if (closed) {
        return Promise.reject(exitBeforeMarkerError(label, expected, closeCode ?? closeSignal))
      }
      const stdoutFinished =
        child.stdout === null || child.stdout.readableEnded || child.stdout.destroyed
      if (stdoutFinished && (child.exitCode !== null || child.signalCode !== null)) {
        return Promise.reject(
          exitBeforeMarkerError(label, expected, child.exitCode ?? child.signalCode),
        )
      }
      if (pending !== undefined) {
        return Promise.reject(new Error(`${label} already has a pending marker wait.`))
      }
      return new Promise<void>((resolve, reject) => {
        pending = { expected, resolve, reject }
      })
    },
  }
}

export type ValidatedChildMarkers = ReturnType<typeof createValidatedChildMarkers>

/**
 * Waits for the helper's `ready` (its first stdout chunk), runs `afterValidation`, then sends the
 * line that lets the helper act.
 *
 * A caller may collect the helper's stdout from the moment it spawns it and validate before it
 * calls this. The helper starts meanwhile, so its `ready` can reach the caller's listener first. A
 * chunk the stream already emitted therefore counts as `ready`: no second one comes, and waiting
 * for it left the parent and the helper waiting on each other for good. For the same reason a
 * helper that already exited without `ready` is refused here, not left to a `close` already gone.
 */
export async function releaseValidatedChild(input: {
  readonly child: ChildScriptProcess
  readonly label: string
  readonly afterValidation?: () => Promise<void>
}) {
  await new Promise<void>((resolve, reject) => {
    if (input.child.stdout?.readableDidRead === true) {
      resolve()
      return
    }
    const { exitCode, signalCode } = input.child
    if (exitCode !== null || signalCode !== null) {
      reject(new Error(`${input.label} exited before validation (${exitCode ?? signalCode}).`))
      return
    }
    let ready = false
    input.child.stdout?.once('data', () => {
      ready = true
      resolve()
    })
    input.child.once('error', reject)
    input.child.once('close', (code) => {
      if (!ready) reject(new Error(`${input.label} exited before validation (${code}).`))
    })
  })
  try {
    await input.afterValidation?.()
    input.child.stdin?.end('\n')
  } catch (error) {
    input.child.stdin?.destroy()
    input.child.kill()
    throw error
  }
}

export async function abortValidatedChild(
  child: ChildScriptProcess,
  exitCodePromise: Promise<number | null>,
) {
  child.stdin?.destroy()
  child.kill()
  await exitCodePromise.catch(() => undefined)
}
