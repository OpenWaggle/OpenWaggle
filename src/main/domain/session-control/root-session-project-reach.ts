import type { SessionRunStarter } from '@shared/types/session-run-activity'
import type { LocalSessionProfileScope } from '@shared/types/local-session-profile'
import { isLocalUserCallerId } from '@shared/utils/local-user-caller'

export { isLocalUserCallerId }

const PROFILE_CALLER_PREFIX = 'profile:'
const SESSION_AGENT_CALLER_PREFIX = 'session-agent:'
/**
 * Other Sessions that reach and ceiling checks follow through agents starting each other's Runs.
 * Counted by distinct Session across the whole tree of initiators, so two roots that keep answering
 * each other with Follow-ups keep their reach up to `MAX_RUN_INITIATOR_CHAIN_HOPS` Runs rather than
 * losing it after four round trips.
 */
export const MAX_RUN_INITIATOR_CHAIN_DEPTH = 8
/** Runs on the longest initiator path a check follows; beyond it, the check fails closed. */
export const MAX_RUN_INITIATOR_CHAIN_HOPS = 256

type ReachScope = Pick<LocalSessionProfileScope, 'all'>

/**
 * The Session Host stopping Runs as it shuts down. It acts with the desktop user's authority, but
 * a stop of its own is no client's doing, so no Run counts as stopped by it.
 */
export const HOST_SHUTDOWN_CALLER_ID = 'local-user:host-shutdown'

/**
 * The desktop app stopping Runs for an update the person chose to install now (Restart now, #667).
 * It acts with the desktop user's authority (`local-user:`), so a Worker it stops still wakes its
 * parent, and the transcript names the update as what stopped the Run.
 */
export const APP_UPDATE_CALLER_ID = 'local-user:app-update'

/**
 * The Host stopping Runs for a Session Host restart the person asked for (ADR 0109). It acts with
 * the person's authority (`local-user:`), and the transcript names the restart as what stopped
 * the Run.
 */
export const HOST_RESTART_CALLER_ID = 'local-user:host-restart'

/**
 * Who may stop a Run in-process: the desktop user, the app's update, a Session Host restart, or
 * the Host shutting down.
 */
export type InProcessInterruptCallerId =
  | 'gui:local-user'
  | typeof APP_UPDATE_CALLER_ID
  | typeof HOST_RESTART_CALLER_ID
  | typeof HOST_SHUTDOWN_CALLER_ID

export function isProfileCallerId(callerId: string) {
  return callerId.startsWith(PROFILE_CALLER_PREFIX)
}

/** The access profile behind a `profile:<id>` caller, or undefined. */
export function callerProfileId(callerId: string) {
  return isProfileCallerId(callerId) ? callerId.slice(PROFILE_CALLER_PREFIX.length) : undefined
}

const TRANSIENT_MCP_CALLER_PREFIX = 'transient-mcp:'

/** The caller id of an MCP client holding a transient authority, by its authority's digest. */
export function transientMcpCallerId(authorityDigest: string) {
  return `${TRANSIENT_MCP_CALLER_PREFIX}${authorityDigest}`
}

export function isTransientMcpCallerId(callerId: string) {
  return callerId.startsWith(TRANSIENT_MCP_CALLER_PREFIX)
}

export function isSessionAgentCallerId(callerId: string) {
  return callerId.startsWith(SESSION_AGENT_CALLER_PREFIX)
}

/** The caller id of a Session's agent acting in one of its Runs. */
export function sessionAgentCallerId(sessionId: string, runId: string) {
  return `${SESSION_AGENT_CALLER_PREFIX}${sessionId}:${runId}`
}

/** The Session and Run of a `session-agent:<sessionId>:<runId>` caller, or undefined. */
export function parseSessionAgentCallerId(callerId: string) {
  if (!callerId.startsWith(SESSION_AGENT_CALLER_PREFIX)) return undefined
  const separator = callerId.lastIndexOf(':')
  if (separator <= SESSION_AGENT_CALLER_PREFIX.length) return undefined
  return {
    sessionId: callerId.slice(SESSION_AGENT_CALLER_PREFIX.length, separator),
    runId: callerId.slice(separator + 1),
  }
}

/**
 * Whether a root Session agent's own authority reaches every project (ADR 0042).
 *
 * Only a root qualifies, and only when its authority came from the local desktop user or from a
 * CLI profile whose live scope is catalog-wide. A stored authority snapshot narrower than the
 * whole catalog keeps it inside its own project. The origin is read from the caller id, never
 * inferred from missing data, so a transient MCP or unknown origin never qualifies.
 *
 * This is necessary but not sufficient: the Run must also have been started by a caller that
 * reaches every project (see `sessionAgentRunReachesEveryProject`), or a project-scoped caller
 * could drive a desktop Session into other projects.
 *
 * The Hive tool (when the agent calls it) and queued Follow-up delivery (when a Follow-up it
 * sent is delivered later) both decide with this function, so the two cannot drift apart.
 */
export function rootSessionReachesEveryProject(input: {
  readonly isRoot: boolean
  readonly originCallerId: string
  readonly liveProfileScope?: ReachScope
  readonly snapshotScope?: ReachScope
}) {
  if (!input.isRoot) return false
  if (input.snapshotScope && input.snapshotScope.all !== true) return false
  if (isLocalUserCallerId(input.originCallerId)) return true
  if (isProfileCallerId(input.originCallerId)) return input.liveProfileScope?.all === true
  return false
}

const REQUESTED_WAGGLE_RUN_PREFIX = 'waggle-of-'

/**
 * The Run id of the Waggle an agent requests from a classic Run. It has no `session_runs` row of
 * its own; reach and ceiling checks read the classic Run it names instead.
 */
export function requestedWaggleRunId(classicRunId: string) {
  return `${REQUESTED_WAGGLE_RUN_PREFIX}${classicRunId}`
}

/** The classic Run a requested Waggle's Run id names, or undefined for any other Run id. */
export function requestedWaggleClassicRunId(runId: string) {
  return runId.startsWith(REQUESTED_WAGGLE_RUN_PREFIX)
    ? runId.slice(REQUESTED_WAGGLE_RUN_PREFIX.length)
    : undefined
}

/**
 * The `session_runs` row that stands for a Run: the classic Run behind a requested Waggle, or
 * the Run itself. Checks that need a durable Run (reach, ceiling, report source, spawn parent)
 * read this row.
 */
export function durableSessionRunId(runId: string) {
  return requestedWaggleClassicRunId(runId) ?? runId
}

/** A Run whose intent names no caller was started by the desktop app. */
const DESKTOP_CALLER_ID = 'gui:local-user'

/**
 * Who started a Run, from its intent: whoever wrote the work (`authorCallerId`, kept when the
 * person adopts a queued Follow-up) or else its caller, as desktop notifications read it (#667).
 */
export function runStarterOf(intent: {
  readonly callerId: string | null
  readonly authorCallerId: string | null
  readonly hiveWake: boolean
}) {
  const callerId = intent.authorCallerId ?? intent.callerId ?? DESKTOP_CALLER_ID
  const agent = parseSessionAgentCallerId(callerId)
  const starter: SessionRunStarter = isLocalUserCallerId(callerId)
    ? { kind: 'user', callerId }
    : agent
      ? { kind: 'session-agent', callerId, sessionId: agent.sessionId }
      : isProfileCallerId(callerId) || isTransientMcpCallerId(callerId)
        ? { kind: 'client', callerId }
        : { kind: 'other', callerId }
  return intent.hiveWake ? { ...starter, hiveWake: true as const } : starter
}

/** The caller that stopped a Run, as far as its id tells; names are looked up from it (#667). */
export type RunStopperCaller =
  | { readonly kind: 'user' }
  | { readonly kind: 'app-update' }
  | { readonly kind: 'host-restart' }
  | { readonly kind: 'session-agent'; readonly sessionId: string }
  | { readonly kind: 'profile'; readonly profileId: string }
  | { readonly kind: 'mcp-client' }

/**
 * Who a stored `interrupted_by_caller_id` names, or undefined for a caller the transcript cannot
 * name. The Host's own shutdown stop is never stored, so it is not here.
 */
export function runStopperCallerOf(callerId: string) {
  const agent = parseSessionAgentCallerId(callerId)
  const profileId = callerProfileId(callerId)
  const caller: RunStopperCaller | undefined =
    callerId === APP_UPDATE_CALLER_ID
      ? { kind: 'app-update' }
      : callerId === HOST_RESTART_CALLER_ID
        ? { kind: 'host-restart' }
        : isLocalUserCallerId(callerId)
          ? { kind: 'user' }
          : agent
            ? { kind: 'session-agent', sessionId: agent.sessionId }
            : profileId !== undefined
              ? { kind: 'profile', profileId }
              : isTransientMcpCallerId(callerId)
                ? { kind: 'mcp-client' }
                : undefined
  return caller
}
