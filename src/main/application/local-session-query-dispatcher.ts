import { sessionHostRefusal } from '@shared/domain/session-host-refusals'
import type {
  LocalSessionCallerIdentity,
  LocalSessionProfileAuthority,
} from '@shared/types/local-session-profile'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'
import { requiredSessionQueryCapabilities } from '../domain/session-control/session-capability-authorization'
import { SessionAuthorizationTargetRepositoryError } from '../errors'
import type { LocalSessionProfileRepository } from '../ports/local-session-profile-repository'
import { SessionAuthorizationTargetRepository } from '../ports/session-authorization-target-repository'
import { SessionQueryRepository } from '../ports/session-query-repository'
import { SessionWaitService } from '../ports/session-wait-service'
import type { SettingsService } from '../services/settings-service'
import { listPendingAgentLoopInteractions } from './agent-loop-interaction-broker'
import { hivePendingRequestsBySession } from './hive-pending-requests'
import {
  authorizeLocalSessionCommand,
  profileAuthorityForCapabilities,
  refreshNamedProfileCaller,
} from './local-session-command-authorization'
import { canListInteraction } from './local-session-request-listing'
import { refreshBeforeSessionQuery } from './pi-session-projection-refresh'
import { withLiveRunActivity } from './agent-run/run-activity'
import { worktreesListQueryResponse } from './session-worktree-action-access'

function resolveAuthorizedSessionQueryCaller(
  caller: LocalSessionCallerIdentity,
  payload: Extract<LocalSessionCommandPayload, { contract: 'session-query-v2' }>,
  resolveLiveCaller?: () => Promise<LocalSessionCallerIdentity>,
) {
  return Effect.gen(function* () {
    const liveCaller = resolveLiveCaller
      ? yield* Effect.tryPromise({
          try: resolveLiveCaller,
          catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
        })
      : caller
    const refreshedCaller = yield* refreshNamedProfileCaller(liveCaller)
    yield* authorizeLocalSessionCommand({ caller: refreshedCaller, payload })
    return refreshedCaller
  })
}

function authorizeSessionQueryObservation(
  caller: LocalSessionCallerIdentity,
  payload: Extract<LocalSessionCommandPayload, { contract: 'session-query-v2' }>,
  resolveLiveCaller?: () => Promise<LocalSessionCallerIdentity>,
) {
  return resolveAuthorizedSessionQueryCaller(caller, payload, resolveLiveCaller).pipe(
    Effect.map((refreshedCaller) =>
      profileAuthorityForCapabilities(
        refreshedCaller,
        requiredSessionQueryCapabilities(payload.request.query),
      ),
    ),
  )
}

async function observationAuthorityFromExit(
  exit: Exit.Exit<LocalSessionProfileAuthority | undefined, unknown>,
) {
  if (Exit.isSuccess(exit)) return exit.value
  const failure = Cause.findErrorOption(exit.cause)
  if (Option.isSome(failure)) throw failure.value
  throw Cause.squash(exit.cause)
}

function abortSignalEffect(signal: AbortSignal) {
  return Effect.callback<never, Error>((resume) => {
    const abort = () => {
      const reason: unknown = signal.reason
      resume(
        Effect.fail(
          reason instanceof Error ? reason : new Error('Local Session query was cancelled.'),
        ),
      )
    }
    if (signal.aborted) {
      abort()
      return
    }
    signal.addEventListener('abort', abort, { once: true })
    return Effect.sync(() => signal.removeEventListener('abort', abort))
  })
}

export function observeSessionQueryWithSignal<A, E, R>(
  effect: Effect.Effect<A, E, R>,
  signal?: AbortSignal,
) {
  return signal ? Effect.raceFirst(effect, abortSignalEffect(signal)) : effect
}

function isFreshnessBlockingSearch(
  payload: Extract<LocalSessionCommandPayload, { contract: 'session-query-v2' }>,
) {
  const query = payload.request.query
  return (
    query.operation === 'search' &&
    query.mode !== 'lexical' &&
    query.requireFresh === true &&
    (query.waitTimeoutMs ?? 0) > 0
  )
}

function requiresFreshSearchReexecution(
  caller: LocalSessionCallerIdentity,
  resolveLiveCaller: (() => Promise<LocalSessionCallerIdentity>) | undefined,
) {
  return resolveLiveCaller !== undefined || caller.callerId.startsWith('profile:')
}

export function dispatchSessionWaitQuery(
  caller: LocalSessionCallerIdentity,
  payload: Extract<LocalSessionCommandPayload, { contract: 'session-query-v2' }>,
  signal?: AbortSignal,
  resolveLiveCaller?: () => Promise<LocalSessionCallerIdentity>,
) {
  return Effect.gen(function* () {
    const query = payload.request.query
    if (query.operation !== 'wait' && query.operation !== 'exports-wait') {
      return yield* Effect.fail(new Error('Expected a long-running Session query.'))
    }
    const service = yield* SessionWaitService
    const services = yield* Effect.context<
      LocalSessionProfileRepository | SessionAuthorizationTargetRepository | SettingsService
    >()
    const runAuthorization = Effect.runPromiseExitWith(services)
    const resolveObservationAuthority = () =>
      runAuthorization(authorizeSessionQueryObservation(caller, payload, resolveLiveCaller)).then(
        observationAuthorityFromExit,
      )
    const response =
      query.operation === 'wait'
        ? yield* service.wait({
            resolveObservationAuthority,
            ...(signal ? { signal } : {}),
            request: { ...payload.request, query },
          })
        : yield* service.waitForExport({
            resolveObservationAuthority,
            ...(signal ? { signal } : {}),
            request: { ...payload.request, query },
          })
    yield* authorizeSessionQueryObservation(caller, payload, resolveLiveCaller)
    return { contract: 'session-query-v2', response } as const
  })
}

function isSessionNotFound(error: unknown) {
  return (
    error instanceof SessionAuthorizationTargetRepositoryError &&
    error.operation === 'session-not-found'
  )
}

/**
 * A view may still ask about a Session the Host just removed, as one whose Pi file was deleted:
 * the answer is that it is not found, not a failure of the query.
 */
function answerRemovedSession(
  payload: Extract<LocalSessionCommandPayload, { contract: 'session-query-v2' }>,
) {
  return Effect.catchIf(isSessionNotFound, () =>
    Effect.succeed({
      contract: 'session-query-v2',
      response: {
        contractVersion: payload.request.contractVersion,
        requestId: payload.request.requestId,
        outcome: {
          operation: payload.request.query.operation,
          error: {
            ...sessionHostRefusal('session_not_found'),
            message: 'The Session was not found.',
          },
        },
      },
    } as const),
  )
}

export function dispatchSessionRequestsListQuery(
  caller: LocalSessionCallerIdentity,
  payload: Extract<LocalSessionCommandPayload, { contract: 'session-query-v2' }>,
  signal?: AbortSignal,
  resolveLiveCaller?: () => Promise<LocalSessionCallerIdentity>,
) {
  const query = payload.request.query
  if (query.operation !== 'requests-list') {
    throw new Error('Expected a requests-list Session query.')
  }
  const operation = Effect.gen(function* () {
    const liveCaller = yield* resolveAuthorizedSessionQueryCaller(
      caller,
      payload,
      resolveLiveCaller,
    )
    const repository = yield* SessionAuthorizationTargetRepository
    const target = yield* repository.resolve(query.sessionId)
    const requests = listPendingAgentLoopInteractions().filter(
      (interaction) =>
        interaction.sessionId === query.sessionId &&
        canListInteraction(liveCaller, target, interaction),
    )
    const finalCaller = yield* resolveAuthorizedSessionQueryCaller(
      caller,
      payload,
      resolveLiveCaller,
    )
    const finalTarget = yield* repository.resolve(query.sessionId)
    return {
      contract: 'session-query-v2',
      response: {
        contractVersion: payload.request.contractVersion,
        requestId: payload.request.requestId,
        outcome: {
          operation: 'requests-list',
          sessionId: query.sessionId,
          requests: requests.filter((interaction) =>
            canListInteraction(finalCaller, finalTarget, interaction),
          ),
        },
      },
    } as const
  }).pipe(answerRemovedSession(payload))
  return observeSessionQueryWithSignal(operation, signal)
}

export function dispatchSessionRepositoryQuery(
  caller: LocalSessionCallerIdentity,
  payload: Extract<LocalSessionCommandPayload, { contract: 'session-query-v2' }>,
  signal?: AbortSignal,
  resolveLiveCaller?: () => Promise<LocalSessionCallerIdentity>,
) {
  const operation = Effect.gen(function* () {
    const repository = yield* SessionQueryRepository
    let liveCaller = yield* resolveAuthorizedSessionQueryCaller(caller, payload, resolveLiveCaller)
    let authority = profileAuthorityForCapabilities(
      liveCaller,
      requiredSessionQueryCapabilities(payload.request.query),
    )
    const execute = (request: typeof payload.request) =>
      repository.execute({
        callerId: liveCaller.callerId,
        ...(authority ? { authority } : {}),
        // Agents, the CLI and MCP read who acts next on each Worker (ADR 0059).
        pendingRequests: hivePendingRequestsBySession(),
        request,
      })
    yield* refreshBeforeSessionQuery(payload.request.query)
    let response = yield* execute(payload.request)
    if (
      isFreshnessBlockingSearch(payload) &&
      requiresFreshSearchReexecution(caller, resolveLiveCaller)
    ) {
      liveCaller = yield* resolveAuthorizedSessionQueryCaller(caller, payload, resolveLiveCaller)
      authority = profileAuthorityForCapabilities(
        liveCaller,
        requiredSessionQueryCapabilities(payload.request.query),
      )
      const query = payload.request.query
      if (query.operation !== 'search') {
        return yield* Effect.die('Freshness-blocking query changed operation unexpectedly.')
      }
      response = yield* execute({
        ...payload.request,
        query: { ...query, requireFresh: false, waitTimeoutMs: 0 },
      })
    }
    yield* resolveAuthorizedSessionQueryCaller(caller, payload, resolveLiveCaller)
    // An active Run stores its nodes when it settles; its live progress is read here (#667).
    return { contract: 'session-query-v2', response: withLiveRunActivity(response) } as const
  }).pipe(answerRemovedSession(payload))
  return observeSessionQueryWithSignal(operation, signal)
}

/** Answers any Session query, on the path that serves it. */
export function dispatchSessionQuery(
  caller: LocalSessionCallerIdentity,
  payload: Extract<LocalSessionCommandPayload, { contract: 'session-query-v2' }>,
  signal?: AbortSignal,
  resolveLiveCaller?: () => Promise<LocalSessionCallerIdentity>,
) {
  if (payload.request.query.operation === 'requests-list') {
    return dispatchSessionRequestsListQuery(caller, payload, signal, resolveLiveCaller)
  }
  const worktrees = worktreesListQueryResponse(payload)
  if (worktrees) {
    const operation = Effect.gen(function* () {
      yield* resolveAuthorizedSessionQueryCaller(caller, payload, resolveLiveCaller)
      const response = yield* worktrees
      yield* resolveAuthorizedSessionQueryCaller(caller, payload, resolveLiveCaller)
      return response
    })
    return observeSessionQueryWithSignal(operation, signal)
  }
  if (
    payload.request.query.operation === 'wait' ||
    payload.request.query.operation === 'exports-wait'
  ) {
    return dispatchSessionWaitQuery(caller, payload, signal, resolveLiveCaller)
  }
  return dispatchSessionRepositoryQuery(caller, payload, signal, resolveLiveCaller)
}
