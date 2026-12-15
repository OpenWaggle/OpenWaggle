import { type Schema, safeDecodeUnknown } from '@shared/schema'
import {
  archivedItemsChangeSchema,
  archivedItemsQuerySchema,
  archivedItemsRefsQuerySchema,
  archivedSessionIdsSchema,
} from '@shared/schemas/archived-items'
import { archivedSessionsDeleteRequestOptionsSchema } from '@shared/schemas/session-operation-requests'
import {
  type ArchivedItemChanged,
  type ArchivedItemChangeFailure,
  type ArchivedItemChangeTarget,
  type ArchivedItemRef,
  type ArchivedItemsChangeResult,
  type ArchivedSessionsDeletionResult,
  archivedItemKey,
  SESSION_ALREADY_DELETED_MESSAGE,
  SESSION_NOT_ARCHIVED_MESSAGE,
} from '@shared/types/archived-items'
import type { SessionId } from '@shared/types/brand'
import type { KeptChatFolder } from '@shared/types/chat-folder'
import * as Effect from 'effect/Effect'
import * as Result from 'effect/Result'
import { SessionRepository } from '../ports/session-repository'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import {
  archiveSessionWithHive,
  causeMessages,
  deleteSessionWithHive,
  failureReason,
  HiveDeletionIncompleteError,
  unarchiveSessionWithHive,
} from './host-ui-hive-removal-operations'
import { mutateLocalUiSession } from './host-ui-session-lifecycle-operations'
import {
  invalid,
  requireArgCount,
  requireOptionalArgCount,
} from './host-ui-session-operation-validation'
import { deleteSessionSavedNotes } from './memory/session-saved-notes'

/** The session IDs, and the options the window may add. */
const DELETE_ARCHIVED_SESSIONS_MAX_ARGUMENTS = 2

function decodeArgument<A, I>(schema: Schema.Codec<A, I>, value: unknown, label: string) {
  const decoded = safeDecodeUnknown(schema, value)
  return decoded.success
    ? Effect.succeed(decoded.data)
    : invalid(`${label} is invalid: ${decoded.issues.join('; ')}`)
}

/** `[query]`: one page of Settings > Archived items with its Archive facet counts. */
export function queryArchivedItems(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const query = yield* decodeArgument(archivedItemsQuerySchema, args[0], 'Archived items query')
    return yield* (yield* SessionRepository).queryArchivedItems(query)
  })
}

/** `[query]`: the Archived items a filter matches, for Select all. */
export function listArchivedItemRefs(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const query = yield* decodeArgument(
      archivedItemsRefsQuerySchema,
      args[0],
      'Archived items selection query',
    )
    return yield* (yield* SessionRepository).listArchivedItemRefs(query)
  })
}

function changeArchivedItem(ref: ArchivedItemRef, archived: boolean) {
  if (ref.kind === 'branch') {
    return mutateLocalUiSession({
      operation: archived ? 'archive-branch' : 'restore-branch',
      sessionId: ref.sessionId,
      branchId: ref.branchId,
    }).pipe(Effect.asVoid)
  }
  // A session takes the Workers under it along, as the sidebar's Archive and Unarchive do.
  return archived ? archiveSessionWithHive(ref.sessionId) : unarchiveSessionWithHive(ref.sessionId)
}

/** Whether an item's state (its Archive time, or null) is the one a change starts from. */
function startsFrom(state: number | null | undefined, archived: boolean) {
  if (state === undefined) return false
  return archived ? state === null : state !== null
}

/**
 * `[{ archived, items }]`: restores (or, for Undo, archives again) many Archived items in one call.
 * Each item goes through the same Session Host command as restoring it alone, one after another so
 * two branches of one session never race for its tree. Items already in the requested state, for
 * example restored in another window since they were selected, are skipped, so Undo never archives
 * what this restore did not bring back. Undo puts back the Archive times the restore reported.
 * One item failing does not stop the rest.
 */
export function setArchivedItems(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const change = yield* decodeArgument(
      archivedItemsChangeSchema,
      args[0],
      'Archived items change',
    )
    const items = uniqueTargets(change.items)
    const repository = yield* SessionRepository
    const states = yield* repository.readArchivedItemStates(items.map((item) => item.ref))
    const changed: ArchivedItemChanged[] = []
    const skipped: ArchivedItemRef[] = []
    const failed: ArchivedItemChangeFailure[] = []
    for (const item of items) {
      const state = states.get(archivedItemKey(item.ref))
      if (!startsFrom(state, change.archived)) {
        skipped.push(item.ref)
        continue
      }
      const outcome = yield* Effect.result(changeArchivedItem(item.ref, change.archived))
      if (Result.isFailure(outcome)) {
        failed.push({ ref: item.ref, message: failureReason(outcome.failure) })
        continue
      }
      changed.push({ ref: item.ref, archivedAt: state ?? null })
    }
    if (change.archived) yield* putBackArchiveTimes(items, changed)
    return { changed, skipped, failed } satisfies ArchivedItemsChangeResult
  })
}

/**
 * Undo's archive commands stamp now; put back the Archive time each item had before the restore.
 * The archive commands already announced the items, so announce again for other windows to read
 * the times put back rather than the moment of the Undo.
 */
function putBackArchiveTimes(
  items: readonly ArchivedItemChangeTarget[],
  changed: readonly ArchivedItemChanged[],
) {
  return Effect.gen(function* () {
    const changedKeys = new Set(changed.map((entry) => archivedItemKey(entry.ref)))
    const archiveTimes = items.flatMap((item) =>
      item.archivedAt !== undefined && changedKeys.has(archivedItemKey(item.ref))
        ? [{ ref: item.ref, archivedAt: item.archivedAt }]
        : [],
    )
    if (archiveTimes.length === 0) return
    yield* (yield* SessionRepository).setArchiveTimes(archiveTimes)
    for (const sessionId of new Set(archiveTimes.map((entry) => entry.ref.sessionId))) {
      publishSessionHostEvent({ kind: 'session-list-changed', sessionId, change: 'updated' })
    }
  })
}

/** The first target for each item: a repeated ref would otherwise be changed twice. */
function uniqueTargets(targets: readonly ArchivedItemChangeTarget[]) {
  const seen = new Set<string>()
  return targets.filter((target) => {
    const key = archivedItemKey(target.ref)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * One attempt per pass: deleted, with the Workers under it, kept because it left the archive, or
 * failed for another reason.
 */
function deleteIfStillArchived(sessionId: SessionId) {
  return Effect.result(deleteSessionWithHive(sessionId, { requireArchived: true })).pipe(
    Effect.map((outcome) => {
      if (Result.isSuccess(outcome)) {
        return {
          kind: 'deleted',
          sessionIds: outcome.success.sessionIds,
          keptChatFolders: outcome.success.keptChatFolders,
        } as const
      }
      // Workers a deletion took before it stopped stay deleted, whatever kept the Session.
      const sessionIds =
        outcome.failure instanceof HiveDeletionIncompleteError
          ? outcome.failure.deletedSessionIds
          : []
      const messages = causeMessages(outcome.failure)
      if (messages.some((message) => message.includes(SESSION_NOT_ARCHIVED_MESSAGE))) {
        return { kind: 'kept', sessionIds } as const
      }
      if (messages.some((message) => message.includes(SESSION_ALREADY_DELETED_MESSAGE))) {
        return { kind: 'missing', sessionIds } as const
      }
      return { kind: 'failed', message: failureReason(outcome.failure), sessionIds } as const
    }),
  )
}

/**
 * `[sessionIds, options?]`: permanently deletes archived sessions, after the user confirmed, and
 * with `deleteSavedNotes` the notes the deleted ones saved (#622). Each delete
 * requires the session to still be archived, checked inside the Host's removal fence, so one
 * restored elsewhere at any point in the batch is kept, never deleted. A session already gone is
 * reported as missing. Deleting a session deletes the archived Workers under it first; one the
 * deletion of a selected session already took is reported deleted, not missing. A fork source is
 * refused while its forks exist, so failures are retried while a pass still deletes something.
 */
export function deleteArchivedSessions(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireOptionalArgCount(args, 1, DELETE_ARCHIVED_SESSIONS_MAX_ARGUMENTS)
    const decoded = yield* decodeArgument(archivedSessionIdsSchema, args[0], 'Archived sessions')
    const options =
      args[1] === undefined
        ? {}
        : yield* decodeArgument(
            archivedSessionsDeleteRequestOptionsSchema,
            args[1],
            'Archived sessions delete options',
          )
    const sessionIds = [...new Set(decoded)]
    const states = yield* (yield* SessionRepository).readArchivedItemStates(
      sessionIds.map((sessionId) => ({ kind: 'session', sessionId }) as const),
    )
    const stateOf = (sessionId: SessionId) =>
      states.get(archivedItemKey({ kind: 'session', sessionId }))
    const missing = sessionIds.filter((sessionId) => stateOf(sessionId) === undefined)
    const skipped = sessionIds.filter((sessionId) => stateOf(sessionId) === null)
    let pending = sessionIds.filter((sessionId) => typeof stateOf(sessionId) === 'number')
    const deleted: SessionId[] = []
    const selected = new Set<string>(pending)
    const deletedIds = new Set<string>()
    let failed: { sessionId: SessionId; message: string }[] = []
    const keptChatFolders: KeptChatFolder[] = []
    while (pending.length > 0) {
      failed = []
      for (const sessionId of pending) {
        if (deletedIds.has(sessionId)) continue
        const outcome = yield* deleteIfStillArchived(sessionId)
        for (const id of outcome.sessionIds) {
          if (deletedIds.has(id)) continue
          deletedIds.add(id)
          if (selected.has(id)) deleted.push(id)
        }
        if (outcome.kind === 'deleted') keptChatFolders.push(...outcome.keptChatFolders)
        if (outcome.kind === 'kept') skipped.push(sessionId)
        if (outcome.kind === 'missing') missing.push(sessionId)
        if (outcome.kind === 'failed') failed.push({ sessionId, message: outcome.message })
      }
      if (failed.length === 0 || failed.length === pending.length) break
      pending = failed.map((failure) => failure.sessionId)
    }
    // A Session that failed before a later Hive deletion in the pass took it is deleted, not failed.
    failed = failed.filter((failure) => !deletedIds.has(failure.sessionId))
    const result: ArchivedSessionsDeletionResult = {
      deleted,
      skipped,
      missing,
      failed,
      keptChatFolders,
    }
    // Only the notes of sessions that went: a kept or failed one keeps its notes with it.
    if (options.deleteSavedNotes !== true) return result
    return { ...result, savedNotes: yield* deleteSessionSavedNotes(deleted) }
  })
}
