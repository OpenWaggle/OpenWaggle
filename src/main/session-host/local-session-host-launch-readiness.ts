import { awaitWithSignal } from './await-with-signal'
import type { probeLocalSessionHost } from './local-session-client'
import type { LocalSessionClientConnectionInput } from './local-session-client-connection'
import {
  LocalSessionHostUnavailableError,
  unavailableSocketCode,
} from './local-session-client-protocol-error'
import { HOST_POLL_INTERVAL_MS, waitForCondition } from './local-session-host-polling'
import type { LocalSessionHostPaths } from './local-session-paths'

/** What the waits for a launched Host to listen and answer need: the socket, probe and clock. */
export interface LocalSessionHostReadinessDependencies {
  readonly canConnect: (endpoint: string, signal?: AbortSignal) => Promise<boolean>
  readonly probe: typeof probeLocalSessionHost
  readonly now: () => number
  readonly wait: (milliseconds: number, signal?: AbortSignal) => Promise<void>
  readonly refreshPaths: (paths: LocalSessionHostPaths) => Promise<LocalSessionHostPaths>
}

export interface LaunchedSessionHost {
  readonly hasEnded: () => boolean
}

/**
 * The failures that say the Host process a launch started exited before it listened. They are the
 * ordinary unreachable-Host error, so a caller that gets one (the last allowed launch) reads the
 * same name; this set tells the launch loop which ones to retry.
 */
const endedLaunchFailures = new WeakSet<LocalSessionHostUnavailableError>()

function launchedHostEnded() {
  const failure = new LocalSessionHostUnavailableError(
    'The Session Host exited while it was starting.',
  )
  endedLaunchFailures.add(failure)
  return failure
}

/** Whether a launch failed because the Host process it started exited before it listened. */
export function isEndedLaunchFailure(error: unknown) {
  return error instanceof LocalSessionHostUnavailableError && endedLaunchFailures.has(error)
}

export async function waitForCompatibleHost(
  input: LocalSessionClientConnectionInput,
  timeoutMs: number,
  dependencies: LocalSessionHostReadinessDependencies,
  launched: LaunchedSessionHost | undefined,
) {
  let lastFailure: { readonly error: unknown } | undefined
  let ended = false
  const ready = await waitForCondition({
    timeoutMs,
    dependencies,
    ...(input.signal ? { signal: input.signal } : {}),
    condition: async () => {
      // A launched Host that exited never listens: another Host owned the profile, or it failed to
      // start. Waiting the rest of the deadline for it left the window with no Host for minutes
      // after the owner went away (QA round 6 of #599).
      if (launched?.hasEnded()) {
        ended = true
        return true
      }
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
        return true
      } catch (error) {
        lastFailure = { error }
        return false
      }
    },
  })
  if (ended) throw launchedHostEnded()
  if (ready) return
  if (lastFailure) throw lastFailure.error
  throw new LocalSessionHostUnavailableError('Timed out starting the Local Session Host.')
}

/**
 * The probe that closes a launch, once a Host has answered the launch's own wait: that Host can go
 * away again before this probe reaches it (an update hand-off closes its listener mid-startup,
 * Sentry OPENWAGGLE-9). A probe that fails with a disconnect verdict (EPIPE, …) is a Host that is
 * not answering any more, so this waits for one that does — the way the launch's own wait does —
 * and reports the last disconnect only once its deadline has passed. Anything else a probe can
 * fail with still fails the start at once.
 */
export async function waitForCompatibleHostProbe(
  input: LocalSessionClientConnectionInput,
  timeoutMs: number,
  dependencies: LocalSessionHostReadinessDependencies,
) {
  let lastFailure: { readonly error: unknown } | undefined
  const deadline = dependencies.now() + timeoutMs
  while (dependencies.now() < deadline) {
    input.signal?.throwIfAborted()
    const paths = await awaitWithSignal(dependencies.refreshPaths(input.paths), input.signal)
    try {
      return await awaitWithSignal(dependencies.probe({ ...input, paths }), input.signal)
    } catch (error) {
      if (unavailableSocketCode(error) === null) throw error
      lastFailure = { error }
    }
    await awaitWithSignal(dependencies.wait(HOST_POLL_INTERVAL_MS, input.signal), input.signal)
  }
  if (lastFailure) throw lastFailure.error
  throw new LocalSessionHostUnavailableError('Timed out starting the Local Session Host.')
}
