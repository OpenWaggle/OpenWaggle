import type {
  LocalSessionCommandPayload,
  LocalSessionCommandResult,
} from '@shared/types/local-session-protocol'
import { errorCode } from '@shared/utils/node-error'
import {
  isActiveRunStatus,
  type RunSettlement,
  type RunTarget,
  recentRunsQuery,
  settlementForRunStatus,
} from './run-cli-settlement'
import {
  SESSION_CLI_EXIT,
  sessionCliExitCodeForError,
  sessionCliResultErrorKind,
} from './session-cli-exit-status'
import { classifySessionsCliError, type SessionsCliErrorKind } from './sessions-cli-output'

/** Pages of recent Runs searched; a replayed launch may name a Run well behind the newest. */
const RUN_LOOKUP_PAGE_LIMIT = 10
/** Errors that may clear up on their own, so the stream keeps being watched. */
const TRANSIENT_ERROR_KINDS: ReadonlySet<SessionsCliErrorKind> = new Set([
  'host_unavailable',
  'timeout',
])

export type RunLookup =
  | { readonly kind: 'active' }
  | { readonly kind: 'settled'; readonly settlement: RunSettlement }
  | { readonly kind: 'unknown'; readonly reason: string }
  /** Nothing listens at the Host's endpoint: the Host exited, and its Runs with it. */
  | { readonly kind: 'host-gone' }

/**
 * A connect that nothing answered: the endpoint's socket file or pipe is gone, or nothing listens
 * on it. A Host that is only busy still accepts the connection, and times out instead.
 */
export function isNoHostListeningError(error: unknown) {
  if (!(error instanceof Error) || !('syscall' in error)) return false
  const code = errorCode(error)
  return error.syscall === 'connect' && (code === 'ENOENT' || code === 'ECONNREFUSED')
}

type Execute = (payload: LocalSessionCommandPayload) => Promise<LocalSessionCommandResult>

/**
 * Look the Run up among the Session's durable Runs. A missing Run, or an error that will not
 * clear up by waiting, settles the command instead of leaving it waiting forever.
 */
export async function lookUpRun(execute: Execute, target: RunTarget) {
  let cursor: string | undefined
  for (let page = 0; page < RUN_LOOKUP_PAGE_LIMIT; page += 1) {
    const read = await execute(recentRunsQuery(target, cursor)).then(
      (result) => ({ result, errorKind: sessionCliResultErrorKind(result), hostGone: false }),
      (error: unknown) => ({
        result: undefined,
        errorKind: classifySessionsCliError(error),
        hostGone: isNoHostListeningError(error),
      }),
    )
    if (read.hostGone) return { kind: 'host-gone' } satisfies RunLookup
    if (read.errorKind) return lookupForError(read.errorKind, target)
    const result = read.result
    if (!result) return { kind: 'unknown', reason: 'no response' } satisfies RunLookup
    const outcome = result.contract === 'session-query-v2' ? result.response.outcome : undefined
    if (outcome?.operation !== 'turns' || !('turns' in outcome)) {
      return { kind: 'unknown', reason: 'unexpected response' } satisfies RunLookup
    }
    const run = outcome.turns.find((turn) => turn.runId === target.runId)
    if (run) return lookupForStatus(run.status, target)
    if (!outcome.nextCursor) return missingRun(target)
    cursor = outcome.nextCursor
  }
  // Too many newer Runs to search: the Run may still exist, so its state is unknown.
  return {
    kind: 'unknown',
    reason: 'the Run is older than the recent Runs searched',
  } satisfies RunLookup
}

function missingRun(target: RunTarget) {
  return {
    kind: 'settled',
    settlement: {
      exitCode: SESSION_CLI_EXIT.FAILURE,
      message: `the Run is no longer listed for Session ${target.sessionId}.`,
    },
  } satisfies RunLookup
}

function lookupForError(errorKind: SessionsCliErrorKind, target: RunTarget) {
  if (TRANSIENT_ERROR_KINDS.has(errorKind)) {
    return { kind: 'unknown', reason: errorKind } satisfies RunLookup
  }
  return {
    kind: 'settled',
    settlement: {
      exitCode: sessionCliExitCodeForError(errorKind),
      message: `could not read the Run's status (${errorKind}); check it with openwaggle hive read ${target.sessionId}.`,
    },
  } satisfies RunLookup
}

function lookupForStatus(status: string, target: RunTarget) {
  if (isActiveRunStatus(status)) return { kind: 'active' } satisfies RunLookup
  return { kind: 'settled', settlement: settlementForRunStatus(status, target) } satisfies RunLookup
}
