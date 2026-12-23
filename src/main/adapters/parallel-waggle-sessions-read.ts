/**
 * Read-only Session queries for ParallelWaggleSessions (ADR 0100): member facts, reply excerpt
 * and usage cost. Kept beside `parallel-waggle-sessions-host.ts` to keep each file focused.
 */
import type { SessionId } from '@shared/types/brand'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import type { SessionQueryRequest, SessionQueryResponse } from '@shared/types/session-query'
import * as Effect from 'effect/Effect'
import { dispatchNestedLocalSessionCommand } from '../application/local-session-nested-command'
import type { ParallelWaggleSessionFacts } from '../domain/parallel-waggle/parallel-waggle-session-facts'
import { SessionDescendantRunRepository } from '../ports/session-descendant-run-repository'
import { SessionProjectionRepository } from '../ports/session-projection-repository'
import { BOUNDED_TOOL_OUTPUT } from '../ports/session-repository'
import { UsageCostScannerService } from '../ports/usage-cost'
import type { OrganizationWorkspaceRow } from './sqlite-session-organization-workspace'

/**
 * The query contract carries a Workspace's `lifecycleState` as a string, so the literal is typed
 * against the Workspace table's states here: a state renamed there stops compiling.
 */
const WORKSPACE_READY: OrganizationWorkspaceRow['lifecycle_state'] = 'ready'
const DESKTOP_CALLER = 'gui:local-user'
/** The Host answers a member's reads from its own database; this bounds the Runs one read lists. */
const TURNS_LIMIT = 200
/** Pi writes a usage record a moment after the Run it belongs to began. */
const COST_SCAN_SLACK_MS = 60_000

type QueryOutcome = SessionQueryResponse['outcome']
type QueryOf<Operation extends string> = Extract<QueryOutcome, { readonly operation: Operation }>

function failure(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function query(sessionId: string, request: SessionQueryRequest['query']) {
  return Effect.gen(function* () {
    const result = yield* dispatchNestedLocalSessionCommand({
      caller: { callerId: DESKTOP_CALLER, workingDirectory: process.cwd() },
      payload: {
        contract: 'session-query-v2',
        request: {
          contractVersion: SESSION_QUERY_CONTRACT_VERSION,
          requestId: globalThis.crypto.randomUUID(),
          query: request,
        },
      },
    })
    if (result.contract !== 'session-query-v2') {
      return yield* Effect.fail(new Error(`The Host answered a query of ${sessionId} wrongly.`))
    }
    return result.response.outcome
  })
}

function isRead(outcome: QueryOutcome): outcome is QueryOf<'read'> {
  return outcome.operation === 'read' && !('error' in outcome)
}

function isTurns(outcome: QueryOutcome): outcome is QueryOf<'turns'> {
  return outcome.operation === 'turns' && !('error' in outcome)
}

function isRequests(outcome: QueryOutcome): outcome is QueryOf<'requests-list'> {
  return outcome.operation === 'requests-list' && !('error' in outcome)
}

function runFact(activeRunId: string | null, latest: { readonly status: string } | undefined) {
  if (activeRunId !== null) return 'active' as const
  if (latest === undefined) return 'none' as const
  if (latest.status === 'completed') return 'completed' as const
  if (latest.status === 'failed') return 'failed' as const
  return latest.status.startsWith('interrupted') ? ('stopped' as const) : ('failed' as const)
}

export function readMemberFacts(sessionId: SessionId) {
  return Effect.gen(function* () {
    const read = yield* query(sessionId, { operation: 'read', sessionId })
    if (!isRead(read)) return null
    const [turns, requests, descendants, detail] = yield* Effect.all([
      query(sessionId, { operation: 'turns', sessionId, limit: TURNS_LIMIT }),
      query(sessionId, { operation: 'requests-list', sessionId }),
      Effect.flatMap(SessionDescendantRunRepository, (repository) =>
        repository.listActive({ ancestorSessionId: sessionId }),
      ),
      Effect.flatMap(SessionProjectionRepository, (repository) =>
        repository.getOptional(sessionId, BOUNDED_TOOL_OUTPUT),
      ),
    ])
    const runs = isTurns(turns) ? turns.turns : []
    const settled = runs.filter((run) => run.runId !== read.runtime.activeRunId)
    const pending = isRequests(requests) ? requests.requests : []
    const oldest = runs.at(-1)
    return {
      sessionId,
      archived: read.session.archived,
      title: read.session.title,
      worktreePath: read.workspace.kind === 'managed-worktree' ? read.workspace.workingPath : null,
      worktreeReady:
        read.workspace.kind === 'managed-worktree' &&
        read.workspace.lifecycleState === WORKSPACE_READY,
      run: runFact(read.runtime.activeRunId, runs[0]),
      activeRunId: read.runtime.activeRunId,
      hasMessages: (detail?.messages.length ?? 0) > 0,
      pendingInteraction: pending.length > 0,
      descendantRunActive: descendants.length > 0,
      startedAt: oldest?.createdAt ?? null,
      durationMs:
        settled.length === 0
          ? null
          : settled.reduce((total, run) => total + Math.max(0, run.updatedAt - run.createdAt), 0),
      piSessionId: detail?.piSessionId ?? null,
      updatedAt: read.session.updatedAt,
    } satisfies ParallelWaggleSessionFacts
  })
}

export function readMemberLastReply(input: {
  readonly sessionId: SessionId
  readonly maxChars: number
}) {
  return Effect.flatMap(SessionProjectionRepository, (repository) =>
    repository.getOptional(input.sessionId, BOUNDED_TOOL_OUTPUT),
  ).pipe(
    Effect.map((detail) => {
      const reply = detail?.messages.findLast((message) => message.role === 'assistant')
      const text = reply?.parts
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n')
        .trim()
      if (text === undefined || text === '') return null
      return text.length <= input.maxChars
        ? text
        : `${text.slice(0, input.maxChars - 1).trimEnd()}…`
    }),
  )
}

export function readMemberCostUsd(input: {
  readonly piSessionId: string
  readonly sinceMs: number
}) {
  return Effect.flatMap(UsageCostScannerService, (scanner) =>
    Effect.tryPromise({
      try: () =>
        scanner.collectSessions({
          rangeStartMs: Math.max(0, input.sinceMs - COST_SCAN_SLACK_MS),
        }),
      catch: failure,
    }),
  ).pipe(
    Effect.map(({ sessions }) => {
      const mine = sessions.filter((session) => session.sessionId === input.piSessionId)
      // The scanner keeps each Session's spend per day, provider and model: a bucket's spend is
      // its recorded cost plus its estimated cost, and a bucket with neither priced nothing.
      const costs = mine.flatMap((session) =>
        session.buckets.flatMap((bucket) => {
          const cost = bucket.recordedCostUsd + bucket.estimatedCostUsd
          return cost > 0 ? [cost] : []
        }),
      )
      return costs.length === 0 ? null : costs.reduce((total, cost) => total + cost, 0)
    }),
  )
}
