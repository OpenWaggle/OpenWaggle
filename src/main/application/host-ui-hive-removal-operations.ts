import { isActiveWorkerTask } from '@shared/domain/active-worker-task'
import { sessionDeleteRequestOptionsSchema } from '@shared/schemas/session-operation-requests'
import {
  SESSION_ALREADY_DELETED_MESSAGE,
  SESSION_NOT_ARCHIVED_MESSAGE,
} from '@shared/types/archived-items'
import type { SessionId } from '@shared/types/brand'
import type { SessionDeletionResult } from '@shared/types/chat-folder'
import type { SessionDeleteOptions, SessionDeleteRequestOptions } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import * as Result from 'effect/Result'
import {
  type HiveSubtreeMember,
  hiveArchiveIdempotencyPrefix,
  SessionRepository,
} from '../ports/session-repository'
import { describeError, errorCauseChain, userFacingErrorDetail } from '../utils/describe-error'
import { deleteSessionSavedNotes } from './memory/session-saved-notes'
import { deleteSessionWithOptions, organizeSession } from './host-ui-session-lifecycle-operations'
import { keptByDeletion } from './session-deletion-kept'
import {
  decodeSessionOperationArgument,
  requireOptionalArgCount,
  validateSessionId,
} from './host-ui-session-operation-validation'

/**
 * The desktop app archives, restores and deletes a Session together with every Worker under it,
 * so archiving or deleting a Queen takes its whole Hive. The Session Host still acts on one
 * Session per command, as every other caller sees it (ADR 0030 and ADR 0026 Amendments).
 */

const TWO_ARGUMENTS = 2

/**
 * Every message along an error's cause chain. Store failures arrive wrapped in tagged repository
 * errors whose own message is empty, with the reason on a cause.
 */
export function causeMessages(error: unknown) {
  return errorCauseChain(error).flatMap((link) => {
    const message = link instanceof Error ? link.message.trim() : ''
    return message ? [message] : []
  })
}

/** The innermost reason an error gives, safe to show the user. */
export function failureReason(error: unknown) {
  const reason = causeMessages(error).at(-1) ?? describeError(error)
  return userFacingErrorDetail(reason)
}

function workersOf(members: readonly HiveSubtreeMember[]) {
  return members.filter((member) => member.depth > 0)
}

function workerCount(count: number) {
  return `${String(count)} ${count === 1 ? 'Worker' : 'Workers'}`
}

/**
 * Archives every Worker under `rootSessionId` that is not archived yet, parents before their
 * Workers, so a Worker stopped mid-Run never wakes a parent that is still listed. Each archive
 * records the root, so restoring it brings these back. One Worker failing does not stop the rest.
 */
function archiveWorkersUnder(rootSessionId: SessionId, purpose: 'archive' | 'delete') {
  return Effect.gen(function* () {
    // Read once the root is archived: its Run has stopped, so it spawns no more Workers.
    const members = yield* (yield* SessionRepository).listHiveSubtree(rootSessionId)
    const unarchived = workersOf(members).filter((member) => !member.archived)
    const failures: unknown[] = []
    for (const worker of unarchived) {
      const outcome = yield* Effect.result(
        organizeSession(
          { operation: 'archive', sessionId: worker.sessionId },
          'session-archived',
          `${hiveArchiveIdempotencyPrefix(rootSessionId)}${globalThis.crypto.randomUUID()}`,
        ),
      )
      if (Result.isFailure(outcome)) failures.push(outcome.failure)
    }
    const [first] = failures
    if (first !== undefined) {
      const lead =
        purpose === 'archive'
          ? 'The session was archived, but'
          : 'Nothing was deleted, and the session stays archived:'
      return yield* Effect.fail(
        new Error(
          `${lead} ${workerCount(failures.length)} of the ${String(unarchived.length)} under it could not be archived. ${failureReason(first)}`,
        ),
      )
    }
  })
}

/**
 * A Hive deletion that stopped part way. `deletedSessionIds` are the Workers already deleted,
 * which stay deleted; the Session itself was kept.
 */
export class HiveDeletionIncompleteError extends Error {
  readonly deletedSessionIds: readonly SessionId[]

  constructor(message: string, deletedSessionIds: readonly SessionId[]) {
    super(message)
    this.name = 'HiveDeletionIncompleteError'
    this.deletedSessionIds = deletedSessionIds
  }
}

/** `sessions:archive`: the Session, then every Worker under it. */
export function archiveSessionWithHive(sessionId: SessionId) {
  return Effect.gen(function* () {
    yield* organizeSession({ operation: 'archive', sessionId }, 'session-archived')
    yield* archiveWorkersUnder(sessionId, 'archive')
  })
}

/**
 * `sessions:unarchive`: the Session, then the Workers its archive took with it, parents first. A
 * Worker archived on its own, by the user, an agent or Hive cleanup, stays archived, and so does
 * every Worker under one that stays archived.
 */
export function unarchiveSessionWithHive(sessionId: SessionId) {
  return Effect.gen(function* () {
    yield* organizeSession({ operation: 'unarchive', sessionId }, 'session-unarchived')
    const members = yield* (yield* SessionRepository).listHiveSubtree(sessionId)
    const listed = new Set<string>([sessionId])
    const failures: unknown[] = []
    let restorable = 0
    for (const worker of workersOf(members)) {
      const parentListed = worker.parentSessionId !== null && listed.has(worker.parentSessionId)
      if (!worker.archived) {
        listed.add(worker.sessionId)
        continue
      }
      if (!worker.archivedWithRoot || !parentListed) continue
      restorable += 1
      const outcome = yield* Effect.result(
        organizeSession(
          { operation: 'unarchive', sessionId: worker.sessionId },
          'session-unarchived',
        ),
      )
      if (Result.isFailure(outcome)) failures.push(outcome.failure)
      else listed.add(worker.sessionId)
    }
    const [first] = failures
    if (first !== undefined) {
      return yield* Effect.fail(
        new Error(
          `The session was restored, but ${workerCount(failures.length)} of the ${String(restorable)} archived with it could not be: ${failureReason(first)}`,
        ),
      )
    }
  })
}

/** Why one Worker's deletion failed, without the phrases the Archived items outcome is read from. */
function workerDeletionReason(error: unknown) {
  const messages = causeMessages(error)
  return messages.some((message) => message.includes(SESSION_NOT_ARCHIVED_MESSAGE))
    ? 'A Worker under it is no longer archived.'
    : failureReason(error)
}

/**
 * Settings deletes only what is still archived. A Session restored since it was selected is kept,
 * as the Host reports it; a restored Worker keeps the whole Hive, before anything is deleted.
 */
function requireArchivedHive(members: readonly HiveSubtreeMember[]) {
  const [root] = members
  if (root === undefined) return Effect.void
  if (!root.archived) return Effect.fail(new Error(SESSION_NOT_ARCHIVED_MESSAGE))
  return workersOf(members).some((member) => !member.archived)
    ? Effect.fail(
        new Error(
          'A Worker under this session is not archived, so the session was kept. Archive or delete that Worker first.',
        ),
      )
    : Effect.void
}

/**
 * Remove project lists the Sessions it deletes when the person confirms, and refuses if a Worker
 * among them is on an active task (`isActiveWorkerTask`). The Host checks that again when it
 * deletes, and the Runs too: a Run of the Session still going, or a Hive wake, can spawn a Worker
 * after the listing, which archiving the Hive would stop and delete unconfirmed.
 */
function refuseBusyHive(members: readonly HiveSubtreeMember[]) {
  const [root] = members
  if (root?.liveRun === true) {
    return Effect.fail(
      new Error(
        'This session is still running, so it was kept with its Workers. Stop it, then try again.',
      ),
    )
  }
  return workersOf(members).some((member) => member.liveRun || isActiveWorkerTask(member))
    ? Effect.fail(
        new Error(
          'A Worker under this session is still working, so the session and its Workers were kept. Stop that Worker or wait for it to finish, then try again.',
        ),
      )
    : Effect.void
}

function alreadyDeleted(error: unknown) {
  return causeMessages(error).some((message) => message.includes(SESSION_ALREADY_DELETED_MESSAGE))
}

/**
 * Deletes a Session and every Worker under it, deepest first, since the Host refuses to delete a
 * Session a Worker depends on. Unless the deletion requires archived Sessions (Settings > Archived
 * items), the Hive is archived first, which stops every Run in it, so no Run can wake a parent or
 * spawn another Worker while the deletion runs. With `requireArchived`, nothing is deleted unless
 * the Session and every Worker under it are still archived, so restoring the Session or one of its
 * Workers elsewhere keeps the Hive; the Host checks each deletion again. When a Worker cannot be
 * deleted the Session is kept (`HiveDeletionIncompleteError`). A project removal deletes its
 * Sessions leaves first itself, one at a time, so the Workers still under one when it is deleted
 * are those outside the project: a moved Chat's earlier Workers, left in its Chat folder (ADR
 * 0076). They go with it, each deletion still made as part of removing the project, unless the
 * Session or one of them is still at work (`refuseBusyHive`): then nothing is archived or deleted.
 *
 * Returns every Session it deleted, the Chat folders they owned that stayed on disk instead of
 * moving to the Trash (ADR 0076), and the worktrees kept because their project folder is gone.
 */
export function deleteSessionWithHive(sessionId: SessionId, options: SessionDeleteOptions) {
  return Effect.gen(function* () {
    const repository = yield* SessionRepository
    const kept = keptByDeletion()
    const deleteOne = (id: SessionId) =>
      deleteSessionWithOptions(id, options).pipe(
        Effect.tap((outcome) => Effect.sync(() => kept.record(id, outcome))),
      )
    const deletedWith = (sessionIds: readonly SessionId[]) => ({ sessionIds, ...kept.fields() })
    const before = yield* repository.listHiveSubtree(sessionId)
    if (workersOf(before).length === 0) {
      yield* deleteOne(sessionId)
      return deletedWith([sessionId])
    }
    if (options.removingProject) yield* refuseBusyHive(before)
    if (!options.requireArchived) {
      if (before[0]?.archived !== true) {
        yield* organizeSession({ operation: 'archive', sessionId }, 'session-archived')
      }
      yield* archiveWorkersUnder(sessionId, 'delete')
    }
    const members = yield* repository.listHiveSubtree(sessionId)
    if (options.requireArchived) yield* requireArchivedHive(members)
    const workers = workersOf(members).toSorted((left, right) => right.depth - left.depth)
    const deleted: SessionId[] = []
    const failures: unknown[] = []
    for (const worker of workers) {
      const outcome = yield* Effect.result(deleteOne(worker.sessionId))
      if (Result.isSuccess(outcome)) {
        deleted.push(worker.sessionId)
        continue
      }
      if (!alreadyDeleted(outcome.failure)) failures.push(outcome.failure)
    }
    const [first] = failures
    if (first !== undefined) {
      const deletedNote =
        deleted.length === 0
          ? ''
          : ` The ${workerCount(deleted.length)} already deleted stay deleted.`
      return yield* Effect.fail(
        new HiveDeletionIncompleteError(
          `${workerCount(failures.length)} of the ${String(workers.length)} under this session could not be deleted, so the session was kept, archived.${deletedNote} ${workerDeletionReason(first)}`,
          deleted,
        ),
      )
    }
    yield* deleteOne(sessionId).pipe(
      // Every Worker went, so the Workers stay deleted whatever kept the Session itself.
      Effect.mapError(
        (error) =>
          new HiveDeletionIncompleteError(
            `The session could not be deleted, so it was kept, archived. The ${workerCount(deleted.length)} under it were deleted and stay deleted. ${failureReason(error)}`,
            deleted,
          ),
      ),
    )
    return deletedWith([...deleted, sessionId])
  })
}

/** The window's delete options; each absent one is false. */
function validateDeleteOptions(value: unknown) {
  return value === undefined
    ? Effect.succeed<SessionDeleteRequestOptions>({})
    : decodeSessionOperationArgument(sessionDeleteRequestOptionsSchema, value)
}

/**
 * `sessions:delete`. Deleting a discovered Pi session on its own removes it from OpenWaggle and
 * keeps it from being listed again; removing its project keeps the file listable for when the
 * folder is added back (ADR 0051). Either way the Pi file stays.
 */
export function deleteSession(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireOptionalArgCount(args, 1, TWO_ARGUMENTS)
    const sessionId = yield* validateSessionId(args[0])
    const { removingProject, deleteSavedNotes } = yield* validateDeleteOptions(args[1])
    const { sessionIds: _deleted, ...kept } = yield* deleteSessionWithHive(sessionId, {
      removingProject: removingProject === true,
    })
    // Only once the Session is gone: a deletion that failed keeps its notes with it.
    if (deleteSavedNotes !== true) return kept satisfies SessionDeletionResult
    const savedNotes = yield* deleteSessionSavedNotes([sessionId])
    return { ...kept, savedNotes } satisfies SessionDeletionResult
  })
}
