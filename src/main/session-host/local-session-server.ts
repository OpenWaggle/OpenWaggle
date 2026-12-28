import type { BackgroundRunSnapshot } from '@shared/types/background-run'
import type { HostUiWireValue } from '@shared/types/host-ui-protocol'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { LocalSessionClientHello } from '@shared/types/local-session-protocol'
import type {
  SessionHostEventCursor,
  SessionHostEventEnvelope,
} from '@shared/types/session-host-event'
import type { HostMachineConnection } from '../application/host-machine-connection'
import type { SessionHostEventHub } from '../application/session-host-event-hub'
import type {
  SessionHostDrainOptions,
  SessionHostLiveness,
} from '../application/session-host-liveness'
import { LocalSessionConnection } from './local-session-connection'
import {
  isWindowsPipe,
  prepareLocalSessionEndpoint,
  removeLocalSessionEndpoint,
  secureLocalSessionEndpoint,
} from './local-session-endpoint'
import {
  type LocalSessionCursorResolution,
  LocalSessionEventCursorProjection,
} from './local-session-event-cursor-projection'
import type { LocalSessionInflightCommands } from './local-session-inflight-commands'
import { LocalSessionOutboundByteBudget } from './local-session-outbound-budget'
import type { LocalSessionSocketFrameWriter } from './local-session-outbound-writer'
import {
  installLocalSessionProfileAdmissionFencer,
  installLocalSessionProfileAdmissionRefresher,
  installLocalSessionProfileInvalidator,
} from './local-session-profile-invalidation'
import {
  DEFAULT_MAX_CONNECTIONS,
  LocalSessionAuthenticationBudget,
  LocalSessionInboundByteBudget,
  LocalSessionSubscriptionBudget,
} from './local-session-resource-policy'
import type { LocalSessionServerAuthenticator } from './local-session-server-authentication'
import { listenLocalSessionEndpoint, nextEventLoopTurn } from './local-session-server-listen'
import type { LocalSessionSocket } from './local-session-socket'

export type AuthenticatedLocalSessionCaller = LocalSessionCallerIdentity

export interface LocalSessionServerDependencies {
  readonly hostInstanceId: string
  readonly authenticateServer?: LocalSessionServerAuthenticator
  readonly eventHub: SessionHostEventHub
  readonly liveness: SessionHostLiveness
  readonly authenticate: (
    hello: LocalSessionClientHello,
    socket: LocalSessionSocket,
  ) => Promise<AuthenticatedLocalSessionCaller>
  readonly dispatch: (input: {
    readonly caller: AuthenticatedLocalSessionCaller
    readonly negotiatedRevision: number
    readonly eventCursor: SessionHostEventCursor
    readonly resolveEventCursor: (cursor: SessionHostEventCursor) => LocalSessionCursorResolution
    readonly exposeEventCursor: (cursor: SessionHostEventCursor) => SessionHostEventCursor
    readonly payload: unknown
    readonly signal: AbortSignal
    readonly releaseAdmissionReader: () => void
    /** Begin a graceful stop; returns the stopping Host and the Actions it waits for. */
    readonly requestHostStop: (options?: SessionHostDrainOptions) => {
      readonly hostInstanceId: string
      readonly runningActions: number
    }
    /** Who the Host is, its running Actions and whether it drains, for `local-host-v1` status. */
    readonly readHostState: () => {
      readonly hostInstanceId: string
      readonly runningActions: number
      readonly draining: boolean
    }
  }) => Promise<unknown>
  /** Answers a `machine` frame (revision 35); without it, every machine frame fails. */
  readonly dispatchMachine?: (input: {
    readonly caller: AuthenticatedLocalSessionCaller
    readonly negotiatedRevision: number
    readonly channel: string
    readonly args: readonly HostUiWireValue[]
    readonly connection: HostMachineConnection
    readonly signal: AbortSignal
  }) => Promise<unknown>
  readonly authorizeEvent?: (
    caller: AuthenticatedLocalSessionCaller,
    event: SessionHostEventEnvelope,
  ) => Promise<boolean>
  readonly refreshCaller?: (
    caller: AuthenticatedLocalSessionCaller,
  ) => Promise<AuthenticatedLocalSessionCaller>
  readonly snapshotActiveRuns?: () => readonly BackgroundRunSnapshot[]
  readonly authorizeActiveRun?: (
    caller: AuthenticatedLocalSessionCaller,
    snapshot: BackgroundRunSnapshot,
  ) => Promise<boolean>
  readonly handshakeTimeoutMs?: number
  /** Diagnostics only: records which commands are executing when the Host stalls. */
  readonly inflightCommands?: LocalSessionInflightCommands
  readonly maxConnections?: number
  readonly maxSubscriptionsPerConnection?: number
  readonly maxSubscriptionsGlobal?: number
  readonly subscriptionBudget?: LocalSessionSubscriptionBudget
  readonly maxPendingInboundBytesGlobal?: number
  readonly maxPendingOutboundBytesGlobal?: number
  /** How long a frame waits for outbound capacity before stalled readers are closed. */
  readonly outboundCapacityWaitMs?: number
  /** Tests only: the wall-clock limit on one frame's wait for outbound capacity. */
  readonly outboundMaxWaitMs?: number
  readonly maxPendingOutboundFramesPerConnection?: number
  readonly profileAdmissionDrainTimeoutMs?: number
  readonly profileInvalidationCloseTimeoutMs?: number
  readonly writeFrame?: LocalSessionSocketFrameWriter
  readonly maxConcurrentAuthentications?: number
  readonly maxFailedAuthenticationAttempts?: number
  readonly maxFailedAuthenticationAttemptsGlobal?: number
  readonly authenticationFailureWindowMs?: number
  readonly authenticationCooldownMs?: number
  readonly secureEndpoint?: typeof secureLocalSessionEndpoint
  readonly disconnectProfile?: (profileId: string) => void
  readonly describeUpgradeBlockers?: () => Promise<{
    readonly blockingRuns: readonly { readonly sessionId: string; readonly runId: string }[]
    readonly blockingOperations: readonly {
      readonly operationId: string
      readonly operation: string
      readonly targetScope: string
    }[]
  }>
  readonly requestUpgradeDrain?: () => void
}

export interface LocalSessionServerHandle {
  readonly endpoint: string
  readonly close: (removeEndpointAfterClose?: boolean) => Promise<void>
  readonly removeEndpoint: () => Promise<void>
  readonly outboundByteUsage: () => {
    readonly pendingBytes: number
    readonly peakBytes: number
    readonly maxBytes: number
  }
}

function authenticationBudgetFor(dependencies: LocalSessionServerDependencies) {
  return new LocalSessionAuthenticationBudget({
    ...(dependencies.maxConcurrentAuthentications !== undefined
      ? { maxConcurrent: dependencies.maxConcurrentAuthentications }
      : {}),
    ...(dependencies.maxFailedAuthenticationAttempts !== undefined
      ? { maxFailedAttempts: dependencies.maxFailedAuthenticationAttempts }
      : {}),
    ...(dependencies.maxFailedAuthenticationAttemptsGlobal !== undefined
      ? { maxFailedAttemptsGlobal: dependencies.maxFailedAuthenticationAttemptsGlobal }
      : {}),
    ...(dependencies.authenticationFailureWindowMs !== undefined
      ? { failureWindowMs: dependencies.authenticationFailureWindowMs }
      : {}),
    ...(dependencies.authenticationCooldownMs !== undefined
      ? { cooldownMs: dependencies.authenticationCooldownMs }
      : {}),
  })
}

function outboundBudgetFor(dependencies: LocalSessionServerDependencies) {
  return new LocalSessionOutboundByteBudget(dependencies.maxPendingOutboundBytesGlobal, {
    ...(dependencies.outboundCapacityWaitMs === undefined
      ? {}
      : { capacityWaitMs: dependencies.outboundCapacityWaitMs }),
    ...(dependencies.outboundMaxWaitMs === undefined
      ? {}
      : { maxWaitMs: dependencies.outboundMaxWaitMs }),
  })
}

export async function listenLocalSessionServer(
  endpoint: string,
  dependencies: LocalSessionServerDependencies,
) {
  await prepareLocalSessionEndpoint(endpoint)
  const connections = new Set<LocalSessionConnection>()
  const inboundBudget = new LocalSessionInboundByteBudget(dependencies.maxPendingInboundBytesGlobal)
  const outboundBudget = outboundBudgetFor(dependencies)
  const authenticationBudget = authenticationBudgetFor(dependencies)
  const subscriptionBudget = new LocalSessionSubscriptionBudget(dependencies.maxSubscriptionsGlobal)
  const cursorProjection = new LocalSessionEventCursorProjection(dependencies.eventHub)
  const invalidateProfile = (profileId: string) => {
    cursorProjection.invalidateProfile(profileId)
    for (const connection of connections) connection.disconnectRevokedProfile(profileId)
  }
  const releaseProfileInvalidator = installLocalSessionProfileInvalidator(invalidateProfile)
  const releaseProfileAdmissionRefresher = installLocalSessionProfileAdmissionRefresher(
    async (profileId, options) => {
      cursorProjection.rotateProfile(profileId)
      await Promise.all(
        [...connections].map((connection) =>
          connection.refreshProfileAdmission(profileId, options),
        ),
      )
    },
  )
  const releaseProfileAdmissionFencer = installLocalSessionProfileAdmissionFencer(
    async (profileName) => {
      await Promise.all(
        [...connections].map((connection) => connection.fenceProfileAdmission(profileName)),
      )
    },
  )
  const serverDependencies: LocalSessionServerDependencies = {
    ...dependencies,
    disconnectProfile: invalidateProfile,
    subscriptionBudget,
  }
  const quarantinedSockets = new Set<LocalSessionSocket>()
  let admissionOpen = !isWindowsPipe(endpoint)
  let accepting = true
  const accept = (socket: LocalSessionSocket) => {
    if (!accepting) {
      socket.destroy()
      return
    }
    if (!admissionOpen) {
      quarantinedSockets.add(socket)
      socket.once('close', () => quarantinedSockets.delete(socket))
      socket.destroy()
      return
    }
    if (connections.size >= (dependencies.maxConnections ?? DEFAULT_MAX_CONNECTIONS)) {
      socket.destroy()
      return
    }
    const connection = new LocalSessionConnection(
      socket,
      serverDependencies,
      inboundBudget,
      authenticationBudget,
      outboundBudget,
      cursorProjection,
    )
    connections.add(connection)
    socket.once('close', () => connections.delete(connection))
    connection.start()
    // Effect's server pauses each socket until a handler reads it; the connection reads by events.
    socket.resume()
  }
  const releaseProfileHooks = () => {
    releaseProfileInvalidator()
    releaseProfileAdmissionRefresher()
    releaseProfileAdmissionFencer()
  }
  let server: Awaited<ReturnType<typeof listenLocalSessionEndpoint>>
  try {
    server = await listenLocalSessionEndpoint(endpoint, accept)
  } catch (error) {
    releaseProfileHooks()
    throw error
  }
  try {
    await (dependencies.secureEndpoint ?? secureLocalSessionEndpoint)(endpoint)
    if (!admissionOpen) {
      for (const socket of quarantinedSockets) socket.destroy()
      await nextEventLoopTurn()
      await nextEventLoopTurn()
      for (const socket of quarantinedSockets) socket.destroy()
      admissionOpen = true
    }
  } catch (error) {
    releaseProfileHooks()
    accepting = false
    for (const socket of quarantinedSockets) socket.destroy()
    await server.close().catch(() => undefined)
    throw error
  }
  return {
    endpoint,
    close: async (removeEndpointAfterClose = true) => {
      releaseProfileHooks()
      accepting = false
      const closing = server.close()
      for (const connection of connections) connection.shutdown()
      await closing
      if (removeEndpointAfterClose) await removeLocalSessionEndpoint(endpoint)
    },
    removeEndpoint: () => removeLocalSessionEndpoint(endpoint),
    outboundByteUsage: () => ({
      pendingBytes: outboundBudget.pendingBytes,
      peakBytes: outboundBudget.peakBytes,
      maxBytes: outboundBudget.maxBytes,
    }),
  }
}
