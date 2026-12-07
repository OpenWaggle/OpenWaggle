import { MAX_INLINE_VISUALIZATION_PATH_LENGTH } from '@shared/constants/inline-visualization'
import { Schema, SchemaCheck } from '@shared/schema'
import type { InlineVisualizationReadResult } from '@shared/types/inline-visualization'
import { resolveSessionWorkingDir } from '@shared/utils/worktree'
import * as Effect from 'effect/Effect'
import { InlineVisualizationService } from '../ports/inline-visualization-service'
import { withArgumentRefusal } from './host-ui-argument-schemas'
import {
  decodeSessionOperationArgument,
  validateSessionId,
} from './host-ui-session-operation-validation'
import { prepareInlineVisualizationSourceOwner } from './inline-visualization-source-owner'

const visualizationSourcePathSchema = withArgumentRefusal(
  Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(MAX_INLINE_VISUALIZATION_PATH_LENGTH)),
  ),
  'Visualization source path must be a non-empty path.',
)

const SESSION_MISSING = {
  status: 'unavailable',
  reason: 'session-missing',
} as const satisfies InlineVisualizationReadResult

/**
 * Reads a visualization file for the window's frame protocol (ADR 0079): the Session Host checks
 * the owner Session, as `inline-visualization:prepare-source` does, and reads the file from the
 * Session's own folder or working directory on its own disk.
 *
 * The channel is listed read-only although the owner check calls `prepareSession`, which may
 * finish recovering the Session's own folder from an abandoned delete. That step is idempotent,
 * runs under the owner lock and is the same for every read, so a replay or a read while the Host
 * drains changes nothing more. The read after it is read-only, so a read that races a delete
 * cannot restore the folder.
 */
export function readInlineVisualizationSourceOperation(
  rawSessionId: unknown,
  rawSourcePath: unknown,
) {
  return Effect.gen(function* () {
    const sessionId = yield* validateSessionId(rawSessionId)
    const sourcePath = yield* decodeSessionOperationArgument(
      visualizationSourcePathSchema,
      rawSourcePath,
    )
    const owner = yield* prepareInlineVisualizationSourceOwner(sessionId)
    if (owner?.id !== sessionId) return SESSION_MISSING
    const workingPath = resolveSessionWorkingDir(owner, owner.projectPath)
    const visualizations = yield* InlineVisualizationService
    const result: InlineVisualizationReadResult = yield* visualizations.readSource({
      sessionId,
      sourcePath,
      workspaceRoots: workingPath ? [workingPath] : [],
      readOnly: true,
    })
    return result
  })
}
