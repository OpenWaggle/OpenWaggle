import { appLifecycle } from './host-shell/app-lifecycle'
import { SERVICE_HOST_DRAIN_RESTART_EXIT_CODE, SESSION_HOST_SERVICE_SWITCH } from './host-main-file'
import type { SessionHostLiveness } from './application/session-host-liveness'
import type { LocalSessionHostPaths } from './session-host/local-session-paths'
import { stopUnawaited, watchUnadoptableSessionHostEndpoint } from './session-host-endpoint-watch'

const ORPHAN_HOST_GRACE_MS = 10_000

/** What serving reads of a started Host (`startAppSessionHost`). */
interface ServedSessionHost {
  readonly liveness: Pick<SessionHostLiveness, 'hasAcceptedClient' | 'ownerCount' | 'drainReason'>
  readonly stop: () => Promise<void>
  readonly waitUntilStopped: () => Promise<void>
}

/**
 * Serves a started Session Host until it stops: an orphan timer stops a Host no client adopts,
 * and a watch stops one whose endpoint another Host took over. Returns the process's exit code:
 * 0, or for a service Host that a recovery or upgrade drain stopped
 * `SERVICE_HOST_DRAIN_RESTART_EXIT_CODE`, so its service manager starts it again (ADR 0095).
 */
export async function serveSessionHostUntilStopped(
  host: ServedSessionHost,
  paths: Pick<LocalSessionHostPaths, 'endpoint' | 'endpointDirectory'>,
) {
  const orphanTimer = setTimeout(() => {
    // Once an authenticated client adopts this Host, normal idle grace owns its lifetime.
    if (!host.liveness.hasAcceptedClient() && host.liveness.ownerCount() === 0) {
      stopUnawaited(() => host.stop())
    }
  }, ORPHAN_HOST_GRACE_MS)
  const stopWatchingEndpoint = watchUnadoptableSessionHostEndpoint({
    endpoint: paths.endpoint,
    endpointDirectory: paths.endpointDirectory,
    stop: () => host.stop(),
  })
  try {
    await host.waitUntilStopped()
  } finally {
    clearTimeout(orphanTimer)
    stopWatchingEndpoint()
  }
  if (!appLifecycle.commandLine.hasSwitch(SESSION_HOST_SERVICE_SWITCH)) return 0
  const drainReason = host.liveness.drainReason()
  return drainReason === 'recovery' || drainReason === 'upgrade'
    ? SERVICE_HOST_DRAIN_RESTART_EXIT_CODE
    : 0
}
