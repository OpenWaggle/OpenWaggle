import { Schema, SchemaCheck } from '@shared/schema'
import { ARCHIVED_ITEMS_SELECTION_LIMIT } from '@shared/types/archived-items'
import { sessionIdSchema } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import {
  decodeSessionOperationArgument,
  requireArgCount,
} from './host-ui-session-operation-validation'
import { listSessionSavedNotes } from './memory/session-saved-notes'

/** As many Sessions as one delete can take: one row's, or an Archived items selection. */
const savedNotesSessionIdsSchema = Schema.Array(sessionIdSchema).pipe(
  Schema.check(SchemaCheck.maxItems(ARCHIVED_ITEMS_SELECTION_LIMIT)),
)

/**
 * `[sessionIds]`: the notes the Sessions saved, which their delete confirmation lists and offers to
 * delete with them (#622 decision 9).
 */
export function listSavedNotesOfSessions(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const sessionIds = yield* decodeSessionOperationArgument(savedNotesSessionIdsSchema, args[0])
    return yield* listSessionSavedNotes(sessionIds)
  })
}
