import { decodeUnknownOrThrow } from '@shared/schema'
import { inlineVisualizationReadResultSchema } from '@shared/schemas/inline-visualization'
import type { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReadResult } from '@shared/types/inline-visualization'
import * as Effect from 'effect/Effect'
import { invokeConfiguredHostUi } from './gui-session-command-router'

/**
 * The window's frame protocol reads a visualization through the Session Host, which owns the
 * Session and the disk the file is on (ADR 0079). The window reads no file itself.
 */
export function readInlineVisualizationSource(input: {
  readonly sessionId: SessionId
  readonly sourcePath: string
}) {
  return Effect.gen(function* () {
    const remote = yield* Effect.tryPromise(() =>
      invokeConfiguredHostUi('inline-visualization:read-source', [
        input.sessionId,
        input.sourcePath,
      ]),
    )
    // Before the window attached (or once it detached) there is no owner to read (A-F5).
    if (!remote.handled) {
      return {
        status: 'unavailable',
        reason: 'session-missing',
      } satisfies InlineVisualizationReadResult
    }
    const result: InlineVisualizationReadResult = yield* Effect.try(() =>
      decodeUnknownOrThrow(inlineVisualizationReadResultSchema, remote.result),
    )
    return result
  })
}
