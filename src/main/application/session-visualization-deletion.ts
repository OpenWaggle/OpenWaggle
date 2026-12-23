import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'
import { createLogger } from '../logger'
import {
  type InlineVisualizationDeletionStage,
  InlineVisualizationService,
} from '../ports/inline-visualization-service'
import {
  type SessionDeletionOptions,
  SessionProjectionRepository,
} from '../ports/session-projection-repository'
import { HiveAncestry } from '../ports/hive-ancestry'
import { SessionRepository } from '../ports/session-repository'
import { TerminalService } from '../ports/terminal-service'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import { withInlineVisualizationOwnerOperation } from './inline-visualization-owner-operation'
import { forgetSeenNotes } from './memory/session-saved-notes'
import { removeSessionAttachmentsDirectory } from '../utils/attachment-temp-directory'

const logger = createLogger('session-visualization-deletion')

const NO_ANCESTORS: readonly string[] = []

/**
 * The deleted Session's Spawn-lineage ancestors, read before the delete: its lineage row goes
 * with it, so the Host's ancestor refresh finds none afterwards. Best effort, and optional for a
 * runtime without Session Control persistence.
 */
function ancestorsBeforeDeletion(sessionId: SessionId) {
  return Effect.serviceOption(HiveAncestry).pipe(
    Effect.flatMap((ancestry) =>
      Option.isSome(ancestry)
        ? ancestry.value
            .ancestorsOf(String(sessionId))
            .pipe(Effect.orElseSucceed(() => NO_ANCESTORS))
        : Effect.succeed(NO_ANCESTORS),
    ),
  )
}

/**
 * Publishes the deletion, then a catalog-only change for each ancestor, as the ancestor refresh
 * does for any other Worker change: a Queen's line names the Workers it reports (ADR 0051,
 * amended 2026-12-22), and a deleted one must leave it.
 */
function publishDeletion(sessionId: SessionId, ancestors: readonly string[]) {
  publishSessionHostEvent({ kind: 'session-list-changed', sessionId, change: 'deleted' })
  for (const ancestorId of ancestors) {
    publishSessionHostEvent({
      kind: 'session-list-changed',
      sessionId: ancestorId,
      change: 'updated',
      catalogOnly: true,
    })
  }
}

function commitVisualizationDeletion(
  sessionId: SessionId,
  stage: InlineVisualizationDeletionStage,
  ancestors: readonly string[],
) {
  return stage.commit.pipe(
    Effect.catch((error) => {
      logger.warn('Deferred visualization tombstone cleanup after session deletion', {
        sessionId: String(sessionId),
        error: String(error),
      })
      return Effect.void
    }),
    Effect.andThen(
      Effect.gen(function* () {
        const terminals = yield* TerminalService
        yield* terminals.closeAllForOwner(sessionId, true)
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            logger.warn('Deferred terminal history cleanup after session deletion', {
              sessionId: String(sessionId),
              error: error.message,
            })
          }),
        ),
      ),
    ),
    // What the Session was shown of its notes goes with it, whatever happens to the notes (#622).
    Effect.andThen(forgetSeenNotes(String(sessionId))),
    Effect.andThen(
      Effect.tryPromise(() => removeSessionAttachmentsDirectory(String(sessionId))).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            logger.warn('Deferred session attachment folder cleanup after session deletion', {
              sessionId: String(sessionId),
              error: String(error),
            })
          }),
        ),
      ),
    ),
    Effect.ensuring(Effect.sync(() => publishDeletion(sessionId, ancestors))),
  )
}

function settleFailedDeletion(
  sessionId: SessionId,
  stage: InlineVisualizationDeletionStage,
  ancestors: readonly string[],
) {
  return Effect.gen(function* () {
    // Persistence can remove the owner before later Git/Pi cleanup fails.
    // A failed ownership probe must leave the staged files quarantined.
    const repository = yield* SessionRepository
    const owners = yield* repository.listByIds([sessionId])
    return yield* owners.some((owner) => owner.id === sessionId)
      ? stage.rollback
      : commitVisualizationDeletion(sessionId, stage, ancestors)
  }).pipe(Effect.orDie)
}

/** Caller holds the Session tree writer until persistence and file cleanup settle. */
export function deleteSessionWithVisualizations(
  sessionId: SessionId,
  options: SessionDeletionOptions = {},
) {
  return withInlineVisualizationOwnerOperation(
    sessionId,
    Effect.gen(function* () {
      const visualizations = yield* InlineVisualizationService
      const projection = yield* SessionProjectionRepository
      const ancestors = yield* ancestorsBeforeDeletion(sessionId)
      return yield* Effect.acquireUseRelease(
        visualizations.stageSessionDeletion(sessionId),
        () => projection.delete(sessionId, options),
        (stage, exit) =>
          Exit.isFailure(exit)
            ? settleFailedDeletion(sessionId, stage, ancestors)
            : commitVisualizationDeletion(sessionId, stage, ancestors),
      )
    }).pipe(Effect.uninterruptible),
  )
}
