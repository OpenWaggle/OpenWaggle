import { judgeStaleSessionHost, type UserLookupResult } from '@shared/domain/stale-session-host'
import { refuseEndedLogin } from './cli-own-login'
import { validateCommandCliOptions } from './command-cli-option-contract'
import {
  createLocalSessionCliClientInput,
  type LocalSessionCliClientInput,
} from './local-session-cli-client'
import { hasFlag, type ParsedArguments, parseMcpCliArguments } from './mcp-cli-arguments'
import { SESSION_CLI_EXIT, sessionCliExitCodeForError } from './session-cli-exit-status'
import type { SessionHostRestartOutcome } from './session-host/session-host-restart-types'
import { sessionHostRestartDependencies } from './session-host/session-host-restart-client'
import { restartSessionHost } from './session-host/session-host-restart'
import { sessionsCliResponseText, writeSessionsCliError } from './sessions-cli-output'
import { type HostProbe, probeRunningHost, type StatusCliDependencies } from './status-cli'

export interface HostStartDependencies {
  /** Starts the Host when it is not running and resolves the client that reaches it. */
  readonly start?: (arguments_: ParsedArguments) => Promise<LocalSessionCliClientInput>
  readonly status: Pick<StatusCliDependencies, 'probe' | 'lookUpOwnUser' | 'readHostStatus'>
  /** Replaces a stale Host that has no active work; omitted, the default restart does. */
  readonly replaceStaleHost?: (
    client: LocalSessionCliClientInput,
    own: UserLookupResult,
  ) => Promise<SessionHostRestartOutcome>
  readonly writeStdout: (text: string) => Promise<void>
}

/** A stale Host with no active work is replaced; one that gets work meanwhile is left alone. */
function defaultReplaceStaleHost(client: LocalSessionCliClientInput, own: UserLookupResult) {
  return restartSessionHost({
    ...sessionHostRestartDependencies(client, { confirmRuns: () => Promise.resolve(false) }),
    lookUpOwnUser: () => Promise.resolve(own),
  })
}

type HostStartReport =
  | {
      readonly state: 'running'
      readonly hostInstanceId: string
      readonly replacedStaleHost?: true
    }
  /** Left running: it has active work, or replacing it failed. */
  | { readonly state: 'stale'; readonly hostInstanceId: string; readonly activeWork: boolean }
  | Exclude<HostProbe, { readonly state: 'running' }>

/**
 * A stale Host (ADR 0109) is replaced when it has no active Run or Action: Background start runs
 * this at login with no window to ask in, and Scheduled tasks would otherwise go on firing in a
 * Host that cannot reach git. With active work it is left alone.
 */
async function settleStaleHost(
  client: LocalSessionCliClientInput,
  hostInstanceId: string,
  own: UserLookupResult,
  dependencies: HostStartDependencies,
) {
  const readHostStatus = dependencies.status.readHostStatus
  if (!readHostStatus) return { state: 'running', hostInstanceId } satisfies HostStartReport
  const status = await readHostStatus(client).catch(() => null)
  if (!status || judgeStaleSessionHost({ host: status.userLookup, own }) !== 'stale') {
    return { state: 'running', hostInstanceId } satisfies HostStartReport
  }
  if (status.activeRuns !== 0 || status.runningActions !== 0) {
    return { state: 'stale', hostInstanceId, activeWork: true } satisfies HostStartReport
  }
  const outcome = await (dependencies.replaceStaleHost ?? defaultReplaceStaleHost)(client, own)
  // A Run that started since the status was read: replacing the Host asks about it, and here nobody can.
  if (outcome.state === 'cancelled') {
    return { state: 'stale', hostInstanceId, activeWork: true } satisfies HostStartReport
  }
  return outcome.state === 'restarted' || outcome.state === 'started'
    ? ({
        state: 'running',
        hostInstanceId: outcome.hostInstanceId,
        replacedStaleHost: true,
      } satisfies HostStartReport)
    : ({ state: 'stale', hostInstanceId, activeWork: false } satisfies HostStartReport)
}

function formatHostStartReport(report: HostStartReport) {
  if (report.state === 'stale') {
    return report.activeWork
      ? 'Session Host: running, but stale. It still runs from a macOS login that has ended and has active work, so it was left running. Run openwaggle host restart when you can stop that work.'
      : 'Session Host: running, but stale. It still runs from a macOS login that has ended, and replacing it failed. Run openwaggle host restart to see why.'
  }
  if (report.state === 'running' && report.replacedStaleHost) {
    return 'Session Host: running (a stale Host from an ended login was replaced)'
  }
  return `Session Host: ${report.state}`
}

/**
 * `openwaggle host start`: starts the Session Host without a window, if it is not running, and
 * returns. Background start runs it at login so Scheduled tasks keep firing (ADR 0057).
 */
export async function runHostStart(args: readonly string[], dependencies: HostStartDependencies) {
  const parsed = parseMcpCliArguments(args)
  const json = hasFlag(parsed, 'json')
  try {
    validateCommandCliOptions({
      surface: 'OpenWaggle host',
      route: 'start',
      arguments: parsed,
      optionsByRoute: { start: ['json'] },
      booleanOptions: new Set(['json']),
      argumentsByRoute: { start: { minimum: 0, maximum: 0 } },
    })
    // First: a Host started from a shell of an ended login would be stale (ADR 0109).
    const own = dependencies.status.lookUpOwnUser
      ? await refuseEndedLogin(dependencies.status.lookUpOwnUser)
      : 'unknown'
    const client = await (dependencies.start ?? createLocalSessionCliClientInput)(parsed)
    const probe = await probeRunningHost(client, dependencies.status.probe)
    const report: HostStartReport =
      probe.state === 'running'
        ? await settleStaleHost(client, probe.hostInstanceId, own, dependencies)
        : probe
    await dependencies.writeStdout(
      json
        ? sessionsCliResponseText('host start', report, true)
        : `${formatHostStartReport(report)}\n`,
    )
    return report.state === 'running' ? SESSION_CLI_EXIT.SUCCESS : SESSION_CLI_EXIT.HOST_UNAVAILABLE
  } catch (error) {
    return sessionCliExitCodeForError(writeSessionsCliError(error, json))
  }
}
