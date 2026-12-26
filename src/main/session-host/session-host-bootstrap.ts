import { decodeLocalSessionCommandPayloadForRevision } from '@shared/schemas/local-session-protocol'
import * as Effect from 'effect/Effect'
import { dispatchHostMachineRequest } from '../application/host-ui-machine-work-dispatcher'
import {
  authorizeLocalSessionActiveRun,
  authorizeLocalSessionEvent,
  dispatchLocalSessionCommand,
} from '../application/local-session-command-dispatcher'
import { refreshNamedProfileCaller } from '../application/local-session-derived-authority'
import { authenticateLocalSessionProfile } from '../application/local-session-profile-authentication'
import {
  interruptAllSessionRuns,
  interruptAllSessionRunsForRestart,
  interruptAllSessionRunsForUpdate,
} from '../application/session-run-interruption'
import { registerUpdateRunInterruption } from '../application/session-run-interruption-command'
import { appLifecycle } from '../host-shell/app-lifecycle'
import { LocalSessionProfileRepository } from '../ports/local-session-profile-repository'
import type { AppServices } from '../runtime'
import { SettingsService } from '../services/settings-service'
import { listStreamBufferSnapshots } from '../utils/stream-buffer'
import { dispatchLocalHostCommand } from './local-host-command'
import { createLocalSessionAuthenticator } from './local-session-authenticator'
import {
  exposeLocalSessionCommandResultCursor,
  resolveLocalSessionCommandCursor,
} from './local-session-command-event-cursors'
import { isWindowsPipe } from './local-session-endpoint'
import { startLocalSessionHost } from './local-session-host-runtime'
import type { LocalSessionHostPaths } from './local-session-paths'
import type { LocalSessionServerDependencies } from './local-session-server'
import { createLocalSessionServerAuthenticator } from './local-session-server-authentication'
import { ensureLocalUserCredential } from './local-user-credential'
import { SESSION_HOST_SERVICE_SWITCH } from '../host-main-file'
import type { SessionHostOwnership } from './session-host-ownership'
import { recoverHostState } from './session-host-state-recovery'
import { recordSessionHostProcess } from './session-host-process-record'
import { readSessionHostUpgradeBlockers } from './session-host-upgrade-blockers'
import { lookUpHostUser } from './session-host-user-lookup'

type AppEffectRunner = <A, E>(effect: Effect.Effect<A, E, AppServices>) => Promise<A>

/** Answers the desktop app's `machine` frames (revision 35, ADR 0079). */
function machineDispatcher(runEffect: AppEffectRunner) {
  const dispatchMachine: LocalSessionServerDependencies['dispatchMachine'] = ({
    caller,
    negotiatedRevision,
    channel,
    args,
    connection,
    signal,
  }) =>
    runEffect(
      dispatchHostMachineRequest({
        caller,
        channel,
        args,
        context: { connection, negotiatedRevision, signal },
      }),
    )
  return dispatchMachine
}

/**
 * How this Host stops every active Run: at a drain's deadline, as itself (the returned function),
 * and for Restart now on an update, as the app's update (#667). The update's stop reaches the Host
 * as a Host UI request, so this also registers it, once, as the Host starts.
 */
function hostRunInterruptions(runEffect: AppEffectRunner) {
  registerUpdateRunInterruption(() => runEffect(interruptAllSessionRunsForUpdate()))
  return () => runEffect(interruptAllSessionRuns())
}

/**
 * The Host's process record (ADR 0109): written once the Host listens, while it owns the profile,
 * so a Session Host restart can prove which process to kill, and removed as the Host stops its
 * services, before the profile is released, so a successor's record is never the one removed.
 */
function hostProcessRecord(databasePath: string, stopOwnedServices: () => Promise<void>) {
  let record: ReturnType<typeof recordSessionHostProcess> | null = null
  return {
    write: (hostInstanceId: string) => {
      record = recordSessionHostProcess({ databasePath, hostInstanceId })
    },
    stopOwnedServices: async () => {
      try {
        await stopOwnedServices()
      } finally {
        await record?.remove()
      }
    },
  }
}

/** The Host's own `local-host-v1` commands: stop and status (ADR 0039, ADR 0047, ADR 0109). */
function dispatchHostCommand(
  runEffect: AppEffectRunner,
  input: Pick<
    Parameters<typeof dispatchLocalHostCommand>[0],
    'caller' | 'payload' | 'requestHostStop' | 'readHostState'
  >,
) {
  return dispatchLocalHostCommand({
    ...input,
    countBlockingRuns: async () =>
      (await runEffect(readSessionHostUpgradeBlockers)).blockingRuns.length,
    lookUpHostUser: () => lookUpHostUser(),
    interruptRunsForRestart: () => runEffect(interruptAllSessionRunsForRestart()),
    processId: process.pid,
  })
}

/**
 * How long the Host stays up with nothing to do: the idle grace in Settings, which it re-reads, or
 * for good when a service manager runs it (`openwaggle host run`, ADR 0095), since systemd
 * restarts only a Host that failed.
 */
function idleLifetime(runEffect: AppEffectRunner, idleGracePeriodMs: number) {
  return {
    idleGracePeriodMs,
    readIdleGracePeriod: () =>
      runEffect(
        Effect.gen(function* () {
          const service = yield* SettingsService
          return (yield* service.get()).sessionHostIdleGracePeriodMs
        }),
      ),
    keepRunningWhileIdle: appLifecycle.commandLine.hasSwitch(SESSION_HOST_SERVICE_SWITCH),
  }
}

export async function startAppSessionHost(input: {
  readonly paths: LocalSessionHostPaths
  readonly externalOwnership?: SessionHostOwnership
  readonly runEffect: AppEffectRunner
  readonly startOwnedServices: () => Promise<void>
  /** Started once the Host serves clients, not awaited. */
  readonly startServicesAfterListening?: () => Promise<void>
  readonly stopOwnedServices: () => Promise<void>
  readonly startupMark?: (label: string) => void
}) {
  const mark = input.startupMark ?? (() => undefined)
  const localUserCredential = await ensureLocalUserCredential(input.paths.credentialPath)
  const settings = await input.runEffect(
    Effect.gen(function* () {
      const service = yield* SettingsService
      return yield* service.get()
    }),
  )
  const authenticateCaller = createLocalSessionAuthenticator({
    localUserCredential,
    namedProfiles: {
      authenticate: (profileInput) =>
        input.runEffect(
          authenticateLocalSessionProfile({
            ...profileInput,
            now: Date.now(),
          }),
        ),
    },
  })
  const authenticate = async (hello: Parameters<typeof authenticateCaller>[0]) =>
    input.runEffect(refreshNamedProfileCaller(await authenticateCaller(hello)))
  const authenticateServer = createLocalSessionServerAuthenticator({
    localUserCredential,
    resolveProfileCredentialVerifier: (profile) =>
      input.runEffect(
        Effect.gen(function* () {
          const repository = yield* LocalSessionProfileRepository
          const record = yield* repository.findForAuthentication(profile)
          return record?.revokedAt === null ? record.credentialVerifier : null
        }),
      ),
  })

  const processRecord = hostProcessRecord(input.paths.databasePath, input.stopOwnedServices)
  const host = await startLocalSessionHost({
    endpoint: input.paths.endpoint,
    databasePath: input.paths.databasePath,
    ...(isWindowsPipe(input.paths.endpoint) ? { authenticateServer } : {}),
    ...(input.externalOwnership ? { externalOwnership: input.externalOwnership } : {}),
    ...idleLifetime(input.runEffect, settings.sessionHostIdleGracePeriodMs),
    authenticate,
    authorizeEvent: (caller, event) => input.runEffect(authorizeLocalSessionEvent(caller, event)),
    refreshCaller: (caller) => input.runEffect(refreshNamedProfileCaller(caller)),
    snapshotActiveRuns: () => listStreamBufferSnapshots(),
    authorizeActiveRun: (caller, snapshot) =>
      input.runEffect(authorizeLocalSessionActiveRun(caller, snapshot.sessionId)),
    recover: async () => {
      await input.runEffect(recoverHostState())
      mark('host-recovered')
    },
    describeUpgradeBlockers: () => input.runEffect(readSessionHostUpgradeBlockers),
    interruptRunsAtDrainDeadline: hostRunInterruptions(input.runEffect),
    startOwnedServices: async () => {
      await input.startOwnedServices()
      mark('host-owned-services-started')
    },
    ...(input.startServicesAfterListening
      ? { startServicesAfterListening: input.startServicesAfterListening }
      : {}),
    stopOwnedServices: processRecord.stopOwnedServices,
    dispatchMachine: machineDispatcher(input.runEffect),
    dispatch: async ({
      caller,
      negotiatedRevision,
      eventCursor,
      payload,
      signal,
      releaseAdmissionReader,
      resolveEventCursor,
      exposeEventCursor,
      requestHostStop,
      readHostState,
    }) => {
      const decodedPayload = decodeLocalSessionCommandPayloadForRevision(
        payload,
        negotiatedRevision,
      )
      if (decodedPayload.contract === 'local-host-v1') {
        return dispatchHostCommand(input.runEffect, {
          caller,
          payload: decodedPayload,
          requestHostStop,
          readHostState,
        })
      }
      const result = await input.runEffect(
        dispatchLocalSessionCommand({
          caller,
          negotiatedRevision,
          payload: resolveLocalSessionCommandCursor(decodedPayload, resolveEventCursor),
          signal,
          beforeProfileRefresh: releaseAdmissionReader,
        }),
      )
      const exposedResult = exposeLocalSessionCommandResultCursor(result, exposeEventCursor)
      return exposedResult.contract === 'session-query-v2'
        ? { ...exposedResult, response: { ...exposedResult.response, eventCursor } }
        : exposedResult
    },
  })
  mark('host-listening')
  processRecord.write(host.eventHub.hostInstanceId)
  return host
}
