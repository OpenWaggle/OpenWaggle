/**
 * The real dependencies of a Session Host restart (`session-host-restart.ts`) for one Local Session
 * client: the CLI's or the desktop app's. The caller brings how it asks about active Runs and, for
 * a Host a systemd user service runs, how that service restarts.
 */
import { parseJsonUnknown, safeDecodeUnknown, Schema, SchemaCheck } from '@shared/schema'
import { LOCAL_HOST_CONTRACT_VERSION } from '@shared/types/local-host'
import { readProcessStartTime } from '../adapters/node-host/node-process-start-time'
import { fileTextIfPresent } from '../adapters/platform-file-access'
import { describeError } from '../error-description'
import { createLogger } from '../logger'
import { runPlatformEffect } from '../platform/platform-services'
import {
  executeLocalSessionCommand,
  LocalSessionHostUpgradePendingError,
  probeLocalSessionHost,
} from './local-session-client'
import {
  LocalSessionClientProtocolError,
  LocalSessionClientTimeoutError,
  LocalSessionHostUnavailableError,
  unavailableSocketCode,
} from './local-session-client-protocol-error'
import {
  ensureLocalSessionHost,
  isLocalSessionHostUnavailable,
} from './local-session-host-launcher'
import { refreshLocalSessionHostEndpoint } from './local-session-paths'
import {
  type SessionHostProcessRecord,
  sessionHostProcessRecordPath,
} from './session-host-process-record'
import type {
  InspectedSessionHost,
  SessionHostRestartDependencies,
  SessionHostStatus,
} from './session-host-restart-types'
import {
  defaultReleaseDependencies,
  processExists,
  type SessionHostReleaseClient,
  sendSessionHostStop,
} from './session-host-update-release'
import { lookUpOwnUser } from './session-host-user-lookup'

const logger = createLogger('session-host/restart-client')

/** A Host that has not finished its handshake in this time is not answering. */
const INSPECT_PROBE_TIMEOUT_MS = 3_000

const INCOMPATIBLE_HOST_MESSAGE =
  'The Session Host runs a version of OpenWaggle that this one cannot talk to, so it was left running. Use the app or the openwaggle command of its version.'

function failedToConnect(error: unknown) {
  return error instanceof Error && 'syscall' in error && error.syscall === 'connect'
}

/** The connection broke while a Host held it: that Host may still run, or be on its way out. */
const BROKEN_CONNECTION_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
])

function isConnectionBroken(error: unknown) {
  const code = unavailableSocketCode(error)
  return code !== null && BROKEN_CONNECTION_CODES.has(code) && !failedToConnect(error)
}

/** The Host was too slow for its own handshake deadline: as good as no answer. */
function isHandshakeTimeout(error: unknown) {
  return error instanceof LocalSessionClientProtocolError && error.code === 'handshake_timeout'
}

/** Whether an error says the Host gave no answer, rather than that it refused. */
function isUnanswered(error: unknown) {
  return (
    error instanceof LocalSessionClientTimeoutError ||
    (error instanceof LocalSessionHostUnavailableError && !error.incompatible) ||
    isConnectionBroken(error) ||
    isHandshakeTimeout(error)
  )
}

/** Whether a stop found no Host: nothing listens on the socket. */
function isHostGone(error: unknown) {
  return failedToConnect(error) && isLocalSessionHostUnavailable(error)
}

/** Whether a stop got no answer; an older Host that hands over is already stopping. */
function isStopUnanswered(error: unknown) {
  return isUnanswered(error) || error instanceof LocalSessionHostUpgradePendingError
}

/** The state of a Host that failed the status; throws a refusal. */
function unreadHost(error: unknown, hostInstanceId?: string) {
  if (isUnanswered(error)) {
    return {
      state: 'unresponsive',
      ...(hostInstanceId === undefined ? {} : { hostInstanceId }),
    } satisfies InspectedSessionHost
  }
  if (isLocalSessionHostUnavailable(error)) {
    return { state: 'not-running' } satisfies InspectedSessionHost
  }
  if (error instanceof LocalSessionHostUnavailableError && error.incompatible) {
    throw new LocalSessionHostUnavailableError(INCOMPATIBLE_HOST_MESSAGE, { incompatible: true })
  }
  throw error
}

/** The Host's `local-host-v1` status (revision 41, ADR 0110). */
export async function readSessionHostStatus(client: SessionHostReleaseClient) {
  const result = await executeLocalSessionCommand({
    ...client,
    paths: await refreshLocalSessionHostEndpoint(client.paths),
    payload: {
      contract: 'local-host-v1',
      request: { contractVersion: LOCAL_HOST_CONTRACT_VERSION, operation: 'status' },
    },
  })
  if (result.contract !== 'local-host-v1' || result.response.operation !== 'status') {
    throw new Error('The Session Host returned an unexpected response to status.')
  }
  const { hostInstanceId, processId, userLookup, activeRuns, runningActions } = result.response
  const status: SessionHostStatus = {
    hostInstanceId,
    processId,
    userLookup,
    activeRuns,
    runningActions,
  }
  return status
}

/** Whether a Host runs and what it says about itself, without ever starting one. */
export async function inspectSessionHost(client: SessionHostReleaseClient) {
  let hostInstanceId: string
  try {
    const negotiation = await probeLocalSessionHost({
      ...client,
      paths: await refreshLocalSessionHostEndpoint(client.paths),
      timeoutMs: INSPECT_PROBE_TIMEOUT_MS,
    })
    hostInstanceId = negotiation.hostInstanceId
  } catch (error) {
    if (error instanceof LocalSessionHostUpgradePendingError) {
      return {
        state: 'upgrade-pending',
        hostInstanceId: error.hostInstanceId,
        blockingRuns: error.blockingRuns.length,
      } satisfies InspectedSessionHost
    }
    return unreadHost(error)
  }
  try {
    return {
      state: 'running',
      status: await readSessionHostStatus(client),
    } satisfies InspectedSessionHost
  } catch (error) {
    return unreadHost(error, hostInstanceId)
  }
}

export interface SessionHostRestartClientOptions {
  /** How the caller asks about the Runs a restart stops: a count, or `null` when unknown. */
  readonly confirmRuns: (activeRuns: number | null) => Promise<boolean>
  /** Restarts the systemd user service that runs the Host, when one does. */
  readonly restartService?: () => Promise<string | undefined>
}

/**
 * On Linux, how to restart the systemd user service that runs the Host, when one does: systemd
 * restarts that Host, never the client (ADR 0110). Loaded only for a restart.
 */
export async function serviceHostRestart() {
  if (process.platform !== 'linux') return undefined
  const { serviceHostRestarter } = await import('../adapters/server-cli/service-host-restart')
  return serviceHostRestarter()
}

const positiveIntegerSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.positive()),
)

const sessionHostProcessRecordSchema = Schema.Struct({
  processId: positiveIntegerSchema,
  processStartedAt: Schema.Number,
  hostInstanceId: Schema.String,
})

/** The Host's process record, or null when there is none or it cannot be read (logged). */
export async function readSessionHostProcessRecord(databasePath: string) {
  const file = sessionHostProcessRecordPath(databasePath)
  const text = await runPlatformEffect(fileTextIfPresent(file))
  if (text === undefined) return null
  let value: unknown
  try {
    value = parseJsonUnknown(text)
  } catch (error) {
    logger.warn('The Session Host process record is not JSON', { file, ...describeError(error) })
    return null
  }
  const decoded = safeDecodeUnknown(sessionHostProcessRecordSchema, value)
  if (!decoded.success) {
    logger.warn('The Session Host process record cannot be read', { file, issues: decoded.issues })
    return null
  }
  const record: SessionHostProcessRecord = decoded.data
  return record
}

/** How a restart proves and kills the Host of the profile whose database is `databasePath`. */
export function sessionHostKillDependencies(databasePath: string) {
  const dependencies: SessionHostRestartDependencies['kill'] = {
    readProcessRecord: () => readSessionHostProcessRecord(databasePath),
    readProcessStartTime: (pid) =>
      runPlatformEffect(readProcessStartTime({ platform: process.platform, pid, now: Date.now })),
    // The SQLite lock loads only for a kill, never on the window's entry graph.
    isOwnershipLockHeld: async () =>
      (await import('./session-host-ownership')).isSessionHostOwnershipLockHeld(databasePath),
    kill: (pid) => process.kill(pid, 'SIGKILL'),
  }
  return dependencies
}

/** The restart's real dependencies for `client`. */
export function sessionHostRestartDependencies(
  client: SessionHostReleaseClient,
  options: SessionHostRestartClientOptions,
) {
  const release = defaultReleaseDependencies(client)
  const dependencies: SessionHostRestartDependencies = {
    lookUpOwnUser: () => lookUpOwnUser(),
    inspect: () => inspectSessionHost(client),
    confirmRuns: options.confirmRuns,
    requestStop: () => sendSessionHostStop(client, 'restart'),
    isHostGone,
    isUnanswered: isStopUnanswered,
    release: { probe: release.probe, processExists },
    kill: sessionHostKillDependencies(client.paths.databasePath),
    start: async () => (await ensureLocalSessionHost(client)).hostInstanceId,
    ...(options.restartService ? { restartService: options.restartService } : {}),
    now: Date.now,
    wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  }
  return dependencies
}
