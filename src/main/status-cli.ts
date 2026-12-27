import { isTaskScheduleJittered } from '@shared/domain/scheduled-tasks/task-schedule'
import { judgeStaleSessionHost, type UserLookupResult } from '@shared/domain/stale-session-host'
import type { BackgroundRunSnapshot } from '@shared/types/background-run'
import type { LocalSessionCommandResult } from '@shared/types/local-session-protocol'
import { SCHEDULED_TASKS_CONTRACT_VERSION } from '@shared/types/scheduled-task'
import { SESSION_QUERY_CONTRACT_VERSION, type SessionQuery } from '@shared/types/session-query'
import { STATUS_CLI_AGENT_REFUSAL } from './cli-agent-refusals'
import { refuseEndedLogin } from './cli-own-login'
import { writeCliStdout } from './cli-stdout'
import { validateCommandCliOptions } from './command-cli-option-contract'
import { appLifecycle } from './host-shell/app-lifecycle'
import {
  type LocalSessionCliClientInput,
  prepareLocalSessionCliClientInput,
} from './local-session-cli-client'
import { hasFlag, type ParsedArguments, parseMcpCliArguments } from './mcp-cli-arguments'
import { SESSION_CLI_EXIT, sessionCliExitCodeForError } from './session-cli-exit-status'
import {
  executeLocalSessionCommand,
  LocalSessionHostUpgradePendingError,
  probeLocalSessionHost,
  watchLocalSessionEvents,
} from './session-host/local-session-client'
import { isLocalSessionHostUnavailable } from './session-host/local-session-host-launcher'
import { refreshLocalSessionHostEndpoint } from './session-host/local-session-paths'
import type { SessionHostStatus } from './session-host/session-host-restart-types'
import { readSessionHostStatus } from './session-host/session-host-restart-client'
import { lookUpOwnUser } from './session-host/session-host-user-lookup'
import { validateSessionsCliCombinations } from './sessions-cli-option-combinations'
import { sessionsCliResponseText, writeSessionsCliError } from './sessions-cli-output'
import { formatStatusReport, type HostProbe, type StatusReport } from './status-cli-report'
import { mapWithConcurrency } from './utils/map-with-concurrency'

export { formatDuration, formatStatusReport, type HostProbe } from './status-cli-report'
export { mapWithConcurrency } from './utils/map-with-concurrency'
export const STATUS_CLI_USAGE = `OpenWaggle status

Show whether the background Session Host is running and which Runs are active.
This command never starts the Session Host. It exits with status 8 when the Host is
stale: on macOS, a Host that outlived the login it started in can no longer look up your
user, so git, GitHub and stored accounts fail in its Runs; openwaggle host restart
replaces it. If an older Host version is running, it
reports that the Host will hand over to this version once its active work ends, which
any other command would also ask it to do. Checking counts as activity, so an idle Host
waits a little longer before it exits.

Usage:
  openwaggle status [--json]
    [--profile <name> [--credential-stdin|--profile-credential-file <path>]]`

const STATUS_OPTIONS = ['json', 'profile', 'credential-stdin', 'profile-credential-file'] as const
const STATUS_BOOLEAN_OPTIONS = new Set(['json', 'credential-stdin'])
/** Session lookups run a few at a time so many active Runs cannot exhaust Host connections. */
export const STATUS_LOOKUP_CONCURRENCY = 4

type ClientInput = LocalSessionCliClientInput

export interface StatusCliDependencies {
  readonly version: () => string
  readonly now: () => number
  readonly prepareClientInput: typeof prepareLocalSessionCliClientInput
  readonly probe: (input: ClientInput) => Promise<{
    readonly hostInstanceId: string
    readonly revision: number
  }>
  readonly snapshotActiveRuns: (input: ClientInput) => Promise<readonly BackgroundRunSnapshot[]>
  readonly query: (input: ClientInput, query: SessionQuery) => Promise<LocalSessionCommandResult>
  /** The caller's enabled Scheduled tasks; omitted dependencies leave them out of the report. */
  readonly listScheduledTasks?: (input: ClientInput) => Promise<LocalSessionCommandResult>
  readonly writeStdout: (text: string) => Promise<void>
  /** This process's own user lookup (ADR 0109); omitted, nothing is checked. */
  readonly lookUpOwnUser?: () => Promise<UserLookupResult>
  /** The Host's `local-host-v1` status; omitted, a stale Host is not named. */
  readonly readHostStatus?: (input: ClientInput) => Promise<SessionHostStatus>
}

async function snapshotActiveRuns(input: ClientInput) {
  const abort = new AbortController()
  let snapshot: readonly BackgroundRunSnapshot[] = []
  await watchLocalSessionEvents({
    ...input,
    signal: abort.signal,
    onSnapshot: (activeRuns) => {
      snapshot = activeRuns
    },
    // The first cursor marks an established subscription; its snapshot has been delivered.
    onCursor: () => abort.abort(),
    onEvent: () => undefined,
  })
  return snapshot
}

export const defaultStatusCliDependencies: StatusCliDependencies = {
  version: () => appLifecycle.version(),
  now: Date.now,
  prepareClientInput: prepareLocalSessionCliClientInput,
  probe: async (input) =>
    probeLocalSessionHost({ ...input, paths: await refreshLocalSessionHostEndpoint(input.paths) }),
  snapshotActiveRuns: async (input) =>
    snapshotActiveRuns({ ...input, paths: await refreshLocalSessionHostEndpoint(input.paths) }),
  query: async (input, query) =>
    executeLocalSessionCommand({
      ...input,
      paths: await refreshLocalSessionHostEndpoint(input.paths),
      payload: {
        contract: 'session-query-v2',
        request: {
          contractVersion: SESSION_QUERY_CONTRACT_VERSION,
          requestId: globalThis.crypto.randomUUID(),
          query,
        },
      },
    }),
  listScheduledTasks: async (input) =>
    executeLocalSessionCommand({
      ...input,
      paths: await refreshLocalSessionHostEndpoint(input.paths),
      payload: {
        contract: 'scheduled-tasks-v1',
        request: {
          contractVersion: SCHEDULED_TASKS_CONTRACT_VERSION,
          requestId: globalThis.crypto.randomUUID(),
          command: { operation: 'list' },
        },
      },
    }),
  writeStdout: writeCliStdout,
  lookUpOwnUser: () => lookUpOwnUser(),
  readHostStatus: readSessionHostStatus,
}

/**
 * Whether the Host is stale (ADR 0109), or undefined when it was not checked: an access profile
 * may not read the Host's status, and a Host that does not answer it, or a lookup that could not
 * be read, names nothing.
 */
async function hostIsStale(
  input: ClientInput,
  own: UserLookupResult,
  dependencies: StatusCliDependencies,
) {
  if (input.profile || !dependencies.readHostStatus) return undefined
  try {
    const status = await dependencies.readHostStatus(input)
    const verdict = judgeStaleSessionHost({ host: status.userLookup, own })
    return verdict === 'unknown' ? undefined : verdict === 'stale'
  } catch {
    return undefined
  }
}

async function enabledScheduledTasks(input: ClientInput, dependencies: StatusCliDependencies) {
  if (!dependencies.listScheduledTasks) return undefined
  try {
    const result = await dependencies.listScheduledTasks(input)
    if (result.contract !== 'scheduled-tasks-v1') return null
    const outcome = result.response.outcome
    if (outcome.effect !== 'listed') return null
    return outcome.tasks
      .filter((task) => task.enabled)
      .map((task) => ({
        id: task.id,
        name: task.name,
        kind: task.kind,
        nextRunAt: task.nextRunAt,
        jittered: isTaskScheduleJittered(task),
      }))
  } catch {
    return null
  }
}

function queryOutcome(result: LocalSessionCommandResult) {
  return result.contract === 'session-query-v2' ? result.response.outcome : undefined
}

async function lookup(
  input: ClientInput,
  query: SessionQuery,
  dependencies: StatusCliDependencies,
) {
  try {
    const result = await dependencies.query(input, query)
    return queryOutcome(result)
  } catch {
    return undefined
  }
}

async function describeActiveRun(
  input: ClientInput,
  run: BackgroundRunSnapshot,
  dependencies: StatusCliDependencies,
) {
  const [readOutcome, requestsOutcome, statusOutcome] = await Promise.all([
    lookup(input, { operation: 'read', sessionId: run.sessionId }, dependencies),
    lookup(input, { operation: 'requests-list', sessionId: run.sessionId }, dependencies),
    lookup(input, { operation: 'status', sessionId: run.sessionId }, dependencies),
  ])
  const runId =
    statusOutcome?.operation === 'status' && 'activeRunId' in statusOutcome
      ? (statusOutcome.activeRunId ?? null)
      : null
  const session =
    readOutcome?.operation === 'read' && 'session' in readOutcome ? readOutcome.session : undefined
  const pendingQuestions =
    requestsOutcome?.operation === 'requests-list' && 'requests' in requestsOutcome
      ? requestsOutcome.requests.length
      : null
  return {
    sessionId: run.sessionId,
    runId,
    model: run.model,
    startedAt: run.startedAt,
    pendingQuestions,
    title: session?.title ?? null,
    projectPath: session?.projectPath ?? null,
  }
}

/** Ask whether a Session Host answers, without ever launching one. */
export async function probeRunningHost(input: ClientInput, probe: StatusCliDependencies['probe']) {
  try {
    const negotiation = await probe(input)
    return { state: 'running', ...negotiation } satisfies HostProbe
  } catch (error) {
    if (error instanceof LocalSessionHostUpgradePendingError) {
      return {
        state: 'upgrade-pending',
        hostInstanceId: error.hostInstanceId,
        blockingRuns: error.blockingRuns.length,
      } satisfies HostProbe
    }
    if (isLocalSessionHostUnavailable(error)) return { state: 'not-running' } satisfies HostProbe
    throw error
  }
}

/** Probe the Session Host without launching it, then describe its active Runs. */
export async function readStatusReport(
  arguments_: ParsedArguments,
  dependencies: StatusCliDependencies = defaultStatusCliDependencies,
  own: UserLookupResult = 'unknown',
) {
  const version = dependencies.version()
  const input = await dependencies.prepareClientInput(arguments_, {
    agentRefusal: STATUS_CLI_AGENT_REFUSAL,
  })
  const host = await probeRunningHost(input, dependencies.probe)
  if (host.state === 'not-running') return { version, host } satisfies StatusReport
  if (host.state === 'upgrade-pending') return { version, host } satisfies StatusReport
  const snapshots = await dependencies.snapshotActiveRuns(input)
  const [activeRuns, scheduledTasks, stale] = await Promise.all([
    mapWithConcurrency(snapshots, STATUS_LOOKUP_CONCURRENCY, (run) =>
      describeActiveRun(input, run, dependencies),
    ),
    enabledScheduledTasks(input, dependencies),
    hostIsStale(input, own, dependencies),
  ])
  return {
    version,
    host: {
      state: 'running',
      hostInstanceId: host.hostInstanceId,
      protocolRevision: host.revision,
      ...(stale === undefined ? {} : { stale }),
    },
    activeRuns: [...activeRuns].sort((left, right) => left.startedAt - right.startedAt),
    ...(scheduledTasks !== undefined ? { scheduledTasks } : {}),
  } satisfies StatusReport
}

export async function runStatusCli(
  args: readonly string[],
  dependencies: StatusCliDependencies = defaultStatusCliDependencies,
  envelopeCommand: 'status' | 'host status' = 'status',
) {
  const parsed = parseMcpCliArguments(args)
  const json = hasFlag(parsed, 'json')
  try {
    if ((args.length === 1 && args[0] === '-h') || parsed.options.has('help')) {
      await dependencies.writeStdout(`${STATUS_CLI_USAGE}\n`)
      return SESSION_CLI_EXIT.SUCCESS
    }
    validateCommandCliOptions({
      surface: 'OpenWaggle',
      route: 'status',
      arguments: parsed,
      optionsByRoute: { status: STATUS_OPTIONS },
      booleanOptions: STATUS_BOOLEAN_OPTIONS,
      argumentsByRoute: { status: { minimum: 0, maximum: 0 } },
    })
    validateSessionsCliCombinations('status', parsed)
    // First: in a shell of an ended login nothing else can work, agent or not (ADR 0109).
    const own = dependencies.lookUpOwnUser
      ? await refuseEndedLogin(dependencies.lookUpOwnUser)
      : 'unknown'
    const report = await readStatusReport(parsed, dependencies, own)
    if (json) await dependencies.writeStdout(sessionsCliResponseText(envelopeCommand, report, true))
    else await dependencies.writeStdout(`${formatStatusReport(report, dependencies.now())}\n`)
    // The report is printed either way; a stale Host is a Host that cannot do its work.
    return report.host.state === 'running' && report.host.stale === true
      ? SESSION_CLI_EXIT.HOST_UNAVAILABLE
      : SESSION_CLI_EXIT.SUCCESS
  } catch (error) {
    return sessionCliExitCodeForError(writeSessionsCliError(error, json))
  }
}
