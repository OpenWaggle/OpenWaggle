import type { ChildScriptProcess } from '../adapters/process-entries/child-script-launcher'

export function waitForChildExit(child: ChildScriptProcess) {
  return new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
}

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
