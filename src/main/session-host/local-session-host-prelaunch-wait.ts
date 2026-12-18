import { awaitWithSignal } from './await-with-signal'
import {
  type LocalSessionClientConnectionInput,
  LocalSessionHostUpgradePendingError,
} from './local-session-client-connection'
import {
  defaultLocalSessionHostLauncherDependencies,
  type LocalSessionHostLauncherDependencies,
} from './local-session-host-launcher'
import { waitForCondition } from './local-session-host-polling'
import type { SessionHostPrelaunch } from './session-host-prelaunch-handoff'

/**
 * How long to wait for the Host the boot shim launched to answer: a little past the window's
 * startup deadline. A Host that is still not listening then is left to the usual path, which
 * waits for whichever Host holds the profile; one that listens but keeps refusing the window
 * ends the wait with its reason.
 */
export const PRELAUNCHED_HOST_ANSWER_TIMEOUT_MS = 30_000

/**
 * Waits for the Host the boot shim launched (`boot/session-host-prelaunch.ts`) to answer, the way
 * a client waits for a Host it launched itself. Resolves false, so the caller starts the Host the
 * usual way, once that process has ended without answering (another Host owned the profile, or it
 * failed to start), once it is handing over to an update (the usual path shows that), or when it
 * has not listened within the timeout. Rejects with the last refusal when it listened and kept
 * refusing the window until the timeout.
 */
export async function waitForPrelaunchedLocalSessionHost(
  input: LocalSessionClientConnectionInput & {
    readonly prelaunch: Pick<SessionHostPrelaunch, 'hasEnded'> &
      Partial<Pick<SessionHostPrelaunch, 'launchClaim'>>
    readonly timeoutMs?: number
  },
  dependencies: LocalSessionHostLauncherDependencies = defaultLocalSessionHostLauncherDependencies,
) {
  let answered = false
  let handingOver = false
  let lastFailure: { readonly error: unknown } | undefined
  const waited = waitForCondition({
    timeoutMs: input.timeoutMs ?? PRELAUNCHED_HOST_ANSWER_TIMEOUT_MS,
    dependencies,
    ...(input.signal ? { signal: input.signal } : {}),
    condition: async () => {
      if (input.prelaunch.hasEnded()) return true
      const paths = await awaitWithSignal(dependencies.refreshPaths(input.paths), input.signal)
      if (
        !(await awaitWithSignal(
          dependencies.canConnect(paths.endpoint, input.signal),
          input.signal,
        ))
      ) {
        return false
      }
      try {
        await awaitWithSignal(dependencies.probe({ ...input, paths }), input.signal)
        answered = true
        return true
      } catch (error) {
        if (input.signal?.aborted) throw error
        if (error instanceof LocalSessionHostUpgradePendingError) {
          handingOver = true
          return true
        }
        // It may still be opening; kept, so a Host that never accepts the window says why.
        lastFailure = { error }
        return false
      }
    },
  })
  // The boot shim claimed the launch for this process: released once this wait settles.
  const { launchClaim } = input.prelaunch
  const settled = await waited.finally(() => {
    if (launchClaim) void dependencies.launchClaims?.release(input.paths.stateRoot, launchClaim)
  })
  if (!settled && !handingOver && lastFailure) throw lastFailure.error
  return answered
}
