import type { BackgroundRunSnapshot } from '@shared/types/background-run'
import { LOCAL_SESSION_CURRENT_REVISION } from '@shared/types/local-session-protocol'
import type { Logger } from '@shared/types/logger'
import type { SessionHostEventEnvelope } from '@shared/types/session-host-event'
import { awaitWithSignal } from './await-with-signal'
import type { watchLocalSessionEvents } from './local-session-client'
import { LocalSessionClientProtocolError } from './local-session-client-protocol-error'
import type { ensureLocalSessionHost } from './local-session-host-launcher'
import { type EndpointListenerProbe, type HostGoneWatch, noticeHostGone } from './session-host-gone'
import type { LocalSessionHostPaths, refreshLocalSessionHostEndpoint } from './local-session-paths'
import {
  connectFoundNothingListening,
  probeRecoveryEndpoint,
  REMOTE_RECOVERY_PROBE_INTERVAL_MS,
  type RecoveryHostWatch,
  waitForReconnect,
} from './session-host-renderer-recovery-wait'

export const REMOTE_RECONNECT_DELAY_MS = 250
const REMOTE_RECOVERY_MAX_DELAY_MS = 4_000
const REMOTE_RECOVERY_BACKOFF_FACTOR = 2
const REMOTE_RECOVERY_MAX_BACKOFF_EXPONENT = Math.ceil(
  Math.log(REMOTE_RECOVERY_MAX_DELAY_MS / REMOTE_RECONNECT_DELAY_MS) /
    Math.log(REMOTE_RECOVERY_BACKOFF_FACTOR),
)
/** Retry interval once recovery keeps failing, and after authentication failures. */
const REMOTE_RECOVERY_LONG_DELAY_MS = 30_000
/** Consecutive failed recoveries after which the pump logs one error and retries slowly. */
const REMOTE_RECOVERY_ESCALATION_ATTEMPTS = 10
/** How long a subscription must stay up before its failure no longer counts as consecutive. */
export const REMOTE_HEALTHY_SUBSCRIPTION_MS = 10_000
/**
 * The Host throttles authentication for 30 s after a burst of failed attempts from any local
 * client. A Host-wide throttle says so; older Hosts report it as an ordinary
 * `authentication_failed`, so that code waits out the throttle once a quick retry has failed too.
 */
const QUICK_AUTHENTICATION_RETRIES = 1

function needsSlowRetry(error: unknown, attempt: number) {
  if (!(error instanceof LocalSessionClientProtocolError)) return false
  if (error.code === 'authentication_throttled') return true
  return error.code === 'authentication_failed' && attempt > QUICK_AUTHENTICATION_RETRIES
}

class RemoteSessionHostSubscriptionClosedError extends Error {
  constructor() {
    super('Remote Session Host closed the renderer subscription.')
    this.name = 'RemoteSessionHostSubscriptionClosedError'
  }
}

export interface RemoteSessionHostRendererBridgeDependencies {
  readonly watch: typeof watchLocalSessionEvents
  readonly ensure: (input: Parameters<typeof ensureLocalSessionHost>[0]) => Promise<unknown>
  readonly refreshPaths: typeof refreshLocalSessionHostEndpoint
  readonly wait: (milliseconds: number, signal?: AbortSignal) => Promise<void>
  readonly logger: Pick<Logger, 'warn' | 'error'>
  readonly now?: () => number
  readonly hasNoListener?: EndpointListenerProbe
}

interface RemoteSessionHostRendererPumpHandlers {
  /**
   * Whether the stream reaches the Host: false when a subscription fails or closes, true when the
   * next one delivers its snapshot. A resync is neither.
   */
  readonly onReachability?: (reachable: boolean) => void
  readonly hostGone?: HostGoneWatch
  /**
   * `hostRestarted`: the snapshot follows the Host's `host-restarted` resync, so the Host that ran
   * the Runs the window relayed exited, even when another was listening by the time it looked.
   */
  readonly onSnapshot: (
    snapshots: readonly BackgroundRunSnapshot[],
    context: { readonly hostRestarted: boolean },
  ) => void
  readonly onResyncRequired: (reason: string) => void
  readonly onEvent: (event: SessionHostEventEnvelope) => void
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** Attempts that are not a power of two are counted into the next logged one. */
function isLoggedRecoveryAttempt(attempt: number) {
  return attempt > 0 && Number.isInteger(Math.log2(attempt))
}

/** Logs attempts 1, 2, 4, 8, ... and escalates once; returns whether this attempt logged. */
function logRecoveryAttempt(
  logger: RemoteSessionHostRendererBridgeDependencies['logger'],
  attempt: number,
  details: object,
) {
  if (attempt === REMOTE_RECOVERY_ESCALATION_ATTEMPTS) {
    logger.error('Remote Session Host renderer connection keeps failing; retrying slowly.', details)
    return true
  }
  if (!isLoggedRecoveryAttempt(attempt)) return false
  logger.warn('Remote Session Host renderer connection is degraded; retrying.', details)
  return true
}

export function remoteRecoveryDelay(attempt: number, error: unknown) {
  if (attempt >= REMOTE_RECOVERY_ESCALATION_ATTEMPTS || needsSlowRetry(error, attempt)) {
    return REMOTE_RECOVERY_LONG_DELAY_MS
  }
  const exponent = Math.min(Math.max(0, attempt - 1), REMOTE_RECOVERY_MAX_BACKOFF_EXPONENT)
  return Math.min(
    REMOTE_RECONNECT_DELAY_MS * REMOTE_RECOVERY_BACKOFF_FACTOR ** exponent,
    REMOTE_RECOVERY_MAX_DELAY_MS,
  )
}

/**
 * What the wait after this attempt probes, when it will be long enough to probe at all. It is
 * armed when nothing listened as this recovery began: the failed subscription's connect found no
 * Host, or nothing listens before `ensure` runs. A Host that `ensure` or another client
 * (`openwaggle run`) starts meanwhile then ends the wait at the next probe, even one that came up
 * while this window's own launch failed, and the long backoff between launches never keeps a
 * window from a Host that is already back.
 */
async function recoveryHostWatch(input: {
  readonly paths: LocalSessionHostPaths
  readonly dependencies: RemoteSessionHostRendererBridgeDependencies
  readonly signal: AbortSignal
  readonly error: unknown
  readonly attempt: number
}) {
  const { hasNoListener, refreshPaths } = input.dependencies
  if (!hasNoListener) return undefined
  if (remoteRecoveryDelay(input.attempt, input.error) <= REMOTE_RECOVERY_PROBE_INTERVAL_MS) {
    return undefined
  }
  const endpoint = { paths: input.paths, refreshPaths, hasNoListener }
  const armed =
    connectFoundNothingListening(input.error) ||
    (await probeRecoveryEndpoint(endpoint, input.signal)) === 'nothing-listens'
  const watch: RecoveryHostWatch = { ...endpoint, armed }
  return watch
}

async function recoverRemoteRendererConnection(input: {
  readonly paths: LocalSessionHostPaths
  readonly clientVersion: string
  readonly dependencies: RemoteSessionHostRendererBridgeDependencies
  readonly signal: AbortSignal
  readonly error: unknown
  readonly attempt: number
  readonly suppressedWarnings: number
}) {
  // No failure stops the pump. The renderer has no other source of live Session events, so
  // stopping froze every Session until OpenWaggle restarted. Hosts mark connection-level failures
  // such as a handshake timeout under load non-retryable, an older Host that outlived a GUI update
  // still does, and nothing the launcher reports is permanent for the GUI's own connection.
  // Persistent failures retry slowly instead.
  const hostWatch = await recoveryHostWatch(input)
  let ensureError: unknown
  try {
    await awaitWithSignal(
      input.dependencies.ensure({
        paths: input.paths,
        clientKind: 'gui',
        clientVersion: input.clientVersion,
        supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION],
        signal: input.signal,
      }),
      input.signal,
    )
  } catch (error) {
    if (input.signal.aborted) return { retry: false, logged: false }
    ensureError = error
  }

  const failure = ensureError ?? input.error
  const delayMs = remoteRecoveryDelay(input.attempt, failure)
  const details = {
    attempt: input.attempt,
    delayMs,
    error: errorMessage(failure),
    ...(input.suppressedWarnings > 0 ? { suppressedWarnings: input.suppressedWarnings } : {}),
  }
  const logged = logRecoveryAttempt(input.dependencies.logger, input.attempt, details)
  const retry = await waitForReconnect({
    dependencies: input.dependencies,
    delayMs,
    signal: input.signal,
    failureMessage: 'Remote Session Host renderer recovery delay failed.',
    ...(hostWatch && delayMs > REMOTE_RECOVERY_PROBE_INTERVAL_MS ? { hostWatch } : {}),
  })
  return { retry, logged }
}

export async function runRemoteSessionHostRendererPump(input: {
  readonly paths: LocalSessionHostPaths
  readonly clientVersion: string
  readonly dependencies: RemoteSessionHostRendererBridgeDependencies
  readonly signal: AbortSignal
  readonly handlers: RemoteSessionHostRendererPumpHandlers
}) {
  let paths = input.paths
  let after: SessionHostEventEnvelope['cursor'] | undefined
  let pendingResyncReason: string | undefined
  const now = input.dependencies.now ?? (() => performance.now())
  let recoveryAttempts = 0
  let suppressedWarnings = 0
  // A snapshot alone does not prove recovery: a Host that fails every subscription right after
  // its snapshot would otherwise retry at the shortest delay forever. Recovery counts once the
  // stream delivers something after it was established, or stays up long enough.
  const markHealthy = () => {
    recoveryAttempts = 0
    suppressedWarnings = 0
  }

  while (!input.signal.aborted) {
    let establishedAt: number | undefined
    let initialCursorSeen = false
    const markEstablished = () => {
      establishedAt ??= now()
    }
    const markHealthyIfLongLived = () => {
      if (establishedAt !== undefined && now() - establishedAt >= REMOTE_HEALTHY_SUBSCRIPTION_MS) {
        markHealthy()
      }
    }
    try {
      paths = await awaitWithSignal(input.dependencies.refreshPaths(paths), input.signal)
      const result = await awaitWithSignal(
        input.dependencies.watch({
          paths,
          clientKind: 'gui',
          clientVersion: input.clientVersion,
          supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION],
          workingDirectory: process.cwd(),
          ...(after ? { after } : {}),
          signal: input.signal,
          onSnapshot: (snapshots) => {
            markEstablished()
            input.handlers.onReachability?.(true)
            input.handlers.onSnapshot(snapshots, {
              hostRestarted: pendingResyncReason === 'host-restarted',
            })
            if (!pendingResyncReason) return
            const reason = pendingResyncReason
            pendingResyncReason = undefined
            input.handlers.onResyncRequired(reason)
          },
          onCursor: (cursor) => {
            // The first cursor confirms the subscription; later ones are stream progress.
            if (initialCursorSeen) markHealthy()
            initialCursorSeen = true
            markEstablished()
            after = cursor
          },
          onEvent: (event) => {
            markEstablished()
            markHealthy()
            after = event.cursor
            input.handlers.onEvent(event)
          },
        }),
        input.signal,
      )
      markHealthyIfLongLived()
      if (result.status === 'resync-required') {
        after = undefined
        pendingResyncReason = result.reason
      }
      if (result.status === 'closed' && !input.signal.aborted) {
        throw new RemoteSessionHostSubscriptionClosedError()
      }
    } catch (error) {
      if (input.signal.aborted) break
      input.handlers.onReachability?.(false)
      await noticeHostGone({
        endpoint: paths.endpoint,
        probe: input.dependencies.hasNoListener,
        watch: input.handlers.hostGone,
        signal: input.signal,
      })
      if (input.signal.aborted) break
      markHealthyIfLongLived()
      recoveryAttempts += 1
      const recovery = await recoverRemoteRendererConnection({
        paths,
        clientVersion: input.clientVersion,
        dependencies: input.dependencies,
        signal: input.signal,
        error,
        attempt: recoveryAttempts,
        suppressedWarnings,
      })
      suppressedWarnings = recovery.logged ? 0 : suppressedWarnings + 1
      if (!recovery.retry) break
      continue
    }
    const retry = await waitForReconnect({
      dependencies: input.dependencies,
      delayMs: REMOTE_RECONNECT_DELAY_MS,
      signal: input.signal,
      failureMessage: 'Remote Session Host renderer reconnect delay failed.',
    })
    if (!retry) break
  }
}
