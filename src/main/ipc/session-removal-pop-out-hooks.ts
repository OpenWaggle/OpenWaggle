import { safeDecodeUnknown } from '@shared/schema'
import { archivedItemsChangeSchema, archivedSessionIdsSchema } from '@shared/schemas/archived-items'
import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type { IpcInvocation } from '../ports/desktop-shell/ipc-transport'
import {
  discardRemovedSessionPopOut,
  expectUserRemovalOfSessionPopOut,
  settleUserRemovalOfSessionPopOut,
} from '../session-pop-out-access'
import type { UserRemovalKind } from '../session-pop-out-removal'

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
) {
  return {
    prepareRemoteArgs: (_event: IpcInvocation, ...args: Args) => {
      for (const sessionId of sessionIdsOf(...args)) {
        expectUserRemovalOfSessionPopOut(sessionId, kind)
      }
      return args
    },
    afterRemote: (_result: unknown, ...args: Args) =>
      Effect.sync(() => {
        for (const sessionId of sessionIdsOf(...args)) discardRemovedSessionPopOut(sessionId, kind)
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

/** The removal channels' hooks, by channel. */
export const sessionPopOutRemovalHooks = {
  archive: removalHooks('archive', (sessionId: SessionId) => [sessionId]),
  delete: removalHooks('delete', (sessionId: SessionId) => [sessionId]),
  setArchivedItems: removalHooks('archive', archivedSessionIds),
  deleteArchivedSessions: removalHooks('delete', deletedArchivedSessionIds),
}
