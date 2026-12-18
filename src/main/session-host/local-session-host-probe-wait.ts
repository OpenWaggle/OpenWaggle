import { awaitWithSignal } from './await-with-signal'
import type { LocalSessionClientConnectionInput } from './local-session-client-connection'
import {
  LocalSessionHostUnavailableError,
  unavailableSocketCode,
} from './local-session-client-protocol-error'
import type { LocalSessionHostLauncherDependencies } from './local-session-host-launcher'
import { HOST_POLL_INTERVAL_MS } from './local-session-host-polling'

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
  dependencies: LocalSessionHostLauncherDependencies,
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
