import {
  sessionResourceIdSchema,
  sessionResourceSessionIdSchema,
} from '@shared/schemas/session-resource'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { SessionResourceRepository } from '../ports/session-resource-repository'
import { preferredSessionResourceFileName } from '../session-resource-content-disposition'
import { prepareImageAttachmentFromBytes } from './host-image-attachment-operations'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'
import { readSessionResourceContentBytes } from './session-resource-content'

const NO_MANAGED_COPY_MESSAGE = 'The requested Session image has no managed attachment copy.'

/**
 * `sessions:resources:prepare-attachment`: the Host reads the image from its own Session resource
 * store and prepares a copy of it, so no bytes cross to the window and back (ADR 0079). The window
 * still checks that the Session is the one it shows, before and after.
 */
export function prepareSessionResourceAttachmentOperation(
  rawSessionId: unknown,
  rawResourceId: unknown,
  rawPreferredFileName?: unknown,
) {
  return Effect.gen(function* () {
    const sessionId = SessionId(
      yield* decodeSessionOperationArgument(sessionResourceSessionIdSchema, rawSessionId),
    )
    const resourceId = yield* decodeSessionOperationArgument(sessionResourceIdSchema, rawResourceId)
    const resource = yield* (yield* SessionResourceRepository).findById(
      sessionId,
      resourceId,
      'images',
    )
    if (!resource?.available || resource.kind !== 'image') {
      return yield* Effect.fail(new Error(NO_MANAGED_COPY_MESSAGE))
    }
    const content = yield* readSessionResourceContentBytes(sessionId, resourceId)
    if (!content?.mimeType.toLowerCase().startsWith('image/')) {
      return yield* Effect.fail(new Error(NO_MANAGED_COPY_MESSAGE))
    }
    return yield* prepareImageAttachmentFromBytes({
      bytes: content.bytes,
      fileName: preferredSessionResourceFileName(rawPreferredFileName) ?? content.fileName,
      mimeType: content.mimeType,
    })
  })
}
