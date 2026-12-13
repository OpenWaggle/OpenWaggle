import { type DecodingSchema, Schema, safeDecodeUnknown } from '@shared/schema'
import {
  archivedItemRefSchema,
  archivedItemsChangeSchema,
  archivedSessionIdsSchema,
} from '@shared/schemas/archived-items'
import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import type { IpcInvocation } from '../ports/desktop-shell/ipc-transport'
import {
  discardRemovedSessionPopOut,
  expectUserRemovalOfSessionPopOut,
  settleUserRemovalOfSessionPopOut,
} from '../session-pop-out-access'
import type { UserRemovalKind } from '../session-pop-out-removal'

const logger = createLogger('session-pop-out')

/**
 * The user archived or deleted Sessions from a window: when one is popped out, its pop-out closes
 * and its drafts go (decision 20). Each Session is marked before the Host is asked, so the Host's
 * `deleted` event, which may come first, drops the drafts too; a delete also marks every Session
 * the Host deletes meanwhile, as a Queen's Workers. An archive by anything else, Hive cleanup or
 * the CLI, reaches no window channel and leaves the pop-out open with its notice.
 */
function removalHooks<Args extends readonly unknown[]>(
  kind: UserRemovalKind,
  sessionIdsOf: (...args: Args) => readonly SessionId[],
  removedByAnswer: (result: unknown) => ReadonlySet<string> | 'all-named' = () => 'all-named',
) {
  return {
    prepareRemoteArgs: (_event: IpcInvocation, ...args: Args) => {
      for (const sessionId of sessionIdsOf(...args)) {
        expectUserRemovalOfSessionPopOut(sessionId, kind)
      }
      return args
    },
    afterRemote: (result: unknown, ...args: Args) =>
      Effect.sync(() => {
        const removed = removedByAnswer(result)
        for (const sessionId of sessionIdsOf(...args)) {
          if (removed === 'all-named' || removed.has(sessionId)) {
            discardRemovedSessionPopOut(sessionId, kind)
          } else {
            settleUserRemovalOfSessionPopOut(sessionId, kind)
          }
        }
      }),
    afterRemoteFailure: (...args: Args) => {
      for (const sessionId of sessionIdsOf(...args)) {
        settleUserRemovalOfSessionPopOut(sessionId, kind)
      }
    },
  }
}

/** The Sessions an "archive again" names; a restore removes nothing. The Host decodes it too. */
function archivedSessionIds(change: unknown) {
  const decoded = safeDecodeUnknown(archivedItemsChangeSchema, change)
  if (!decoded.success || !decoded.data.archived) return []
  return decoded.data.items.flatMap((item) =>
    item.ref.kind === 'session' ? [item.ref.sessionId] : [],
  )
}

function deletedArchivedSessionIds(sessionIds: unknown) {
  const decoded = safeDecodeUnknown(archivedSessionIdsSchema, sessionIds)
  return decoded.success ? decoded.data : []
}

/*
 * The Archived list's channels answer instead of throwing: a Session whose state moved elsewhere
 * (restored in another window) is skipped, and one can fail alone. Only the Sessions the answer
 * names as archived or deleted lose their pop-out; an answer that cannot be read names none.
 */
const archivedAgainAnswerSchema = Schema.Struct({
  changed: Schema.Array(Schema.Struct({ ref: archivedItemRefSchema })),
})
const deletedArchivedAnswerSchema = Schema.Struct({ deleted: Schema.Array(Schema.String) })

/** The channel's answer, or null, logged: the Host's answer no longer has the shape read here. */
function readAnswer<A>(channel: string, schema: DecodingSchema<A>, result: unknown) {
  const decoded = safeDecodeUnknown(schema, result)
  if (decoded.success) return decoded.data
  logger.warn('Could not read the answer to a removal; no pop-out closes', {
    channel,
    issues: decoded.issues,
  })
  return null
}

function archivedAgainByAnswer(result: unknown) {
  const answer = readAnswer('sessions:set-archived-items', archivedAgainAnswerSchema, result)
  return new Set(
    (answer?.changed ?? []).flatMap(({ ref }) => (ref.kind === 'session' ? [ref.sessionId] : [])),
  )
}

function deletedArchivedByAnswer(result: unknown) {
  const answer = readAnswer(
    'sessions:delete-archived-sessions',
    deletedArchivedAnswerSchema,
    result,
  )
  return new Set(answer?.deleted ?? [])
}

/**
 * The removal channels' hooks, by channel. A single archive or delete throws when the Host
 * refuses it, so its answer means the Session it names is removed.
 */
export const sessionPopOutRemovalHooks = {
  archive: removalHooks('archive', (sessionId: SessionId) => [sessionId]),
  delete: removalHooks('delete', (sessionId: SessionId) => [sessionId]),
  setArchivedItems: removalHooks('archive', archivedSessionIds, archivedAgainByAnswer),
  deleteArchivedSessions: removalHooks(
    'delete',
    deletedArchivedSessionIds,
    deletedArchivedByAnswer,
  ),
}
