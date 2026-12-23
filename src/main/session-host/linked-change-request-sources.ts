import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { finishedShellCommand } from '../application/linked-change-request-shell-events'
import {
  linkBranchChangeRequest,
  linkChangeRequest,
  linkShellCreatedChangeRequests,
} from '../application/linked-change-requests'
import { createLogger } from '../logger'
import type { LinkedChangeRequestRepository } from '../ports/linked-change-request-repository'
import {
  installAgentChangeRequestLinker,
  installFoundChangeRequestListener,
} from '../services/source-control/found-change-request-listener'
import { subscribeSessionHostEvents } from './session-host-events'

const logger = createLogger('linked-change-requests')

function logged<A, E, R>(operation: string, effect: Effect.Effect<A, E, R>) {
  return effect.pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() =>
        logger.warn('Could not link a change request', { operation, cause: String(cause) }),
      ),
    ),
  )
}

/**
 * The automatic sources of Linked change requests, in the Session Host: the request a lookup of a
 * managed worktree's branch found, the requests an agent's shell command created, and the ones
 * its `pull_request_create` tool created. Installed
 * before the Host serves clients, since a client's status read is what finds a branch's request.
 */
export const installLinkedChangeRequestSources = Effect.gen(function* () {
  const context = yield* Effect.context<LinkedChangeRequestRepository>()
  const runFork = Effect.runForkWith(context)
  const releaseFound = installFoundChangeRequestListener((found) => {
    runFork(logged('branch', linkBranchChangeRequest(found)))
  })
  const releaseShell = subscribeSessionHostEvents((payload) => {
    const finished = finishedShellCommand(payload)
    if (!finished) return
    runFork(
      logged(
        'shell-command',
        linkShellCreatedChangeRequests(
          SessionId(finished.sessionId),
          finished.command,
          finished.output,
        ),
      ),
    )
  })
  const releaseAgent = installAgentChangeRequestLinker((created) =>
    Effect.runPromiseWith(context)(
      linkChangeRequest(SessionId(created.sessionId), { url: created.url }, 'agent-tool', {
        title: created.title,
      }).pipe(Effect.map((result) => result.status)),
    ),
  )
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      releaseFound()
      releaseShell()
      releaseAgent()
    }),
  )
})
