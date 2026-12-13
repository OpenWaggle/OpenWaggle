import { decodeUnknownOrThrow } from '@shared/schema'
import {
  sessionResourceIdSchema,
  sessionResourceSessionIdSchema,
} from '@shared/schemas/session-resource'
import { preparedAttachmentSchema } from '@shared/schemas/validation'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { GuiSessionCommandNotAttachedError } from '../application/gui-session-command'
import { invokeConfiguredHostUiRaw } from '../application/gui-session-command-router'
import {
  readHostSessionResourceContent,
  readHostSessionResourceThumbnail,
} from '../application/host-ui-session-resource-content-client'
import { clipboard } from '../desktop-shell/clipboard'
import { preferredSessionResourceFileName } from '../session-resource-content-disposition'
import {
  activateSessionResourceContentOwner,
  beginSessionResourceContentRequest,
} from '../session-resource-owner-lifecycle'
import { registerSessionResourceContentReference } from '../session-resource-protocol'
import { typedHandle, typedOn } from './typed-ipc'

function readAvailableImageContent(sessionId: SessionId, resourceId: string) {
  return Effect.gen(function* () {
    const remote = yield* Effect.tryPromise({
      try: () => readHostSessionResourceContent(sessionId, resourceId),
      catch: hostReadError,
    })
    // Session resources live in the Session Host's store, never in the window (A-F5).
    if (!remote.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
    return remote.content
  })
}

/** The Session Host's reason reaches the renderer, not Effect's generic wrapper. */
function hostReadError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

function decodeResourceTarget(rawSessionId: unknown, rawResourceId: unknown) {
  return {
    sessionId: SessionId(decodeUnknownOrThrow(sessionResourceSessionIdSchema, rawSessionId)),
    resourceId: decodeUnknownOrThrow(sessionResourceIdSchema, rawResourceId),
  }
}

function inactiveSessionResourceError() {
  return new Error('The requested Session resource is no longer owned by the opened Session.')
}

export function registerSessionResourceImageHandlers() {
  typedOn('sessions:resources:activate-owner', (event, rawSessionId: unknown) =>
    Effect.sync(() => {
      const sessionId =
        rawSessionId === null
          ? null
          : SessionId(decodeUnknownOrThrow(sessionResourceSessionIdSchema, rawSessionId))
      activateSessionResourceContentOwner(event.sender, sessionId)
    }),
  )

  typedHandle(
    'sessions:resources:read',
    (event, rawSessionId: unknown, rawResourceId: unknown, rawPreferredFileName?: unknown) =>
      Effect.gen(function* () {
        const { sessionId, resourceId } = decodeResourceTarget(rawSessionId, rawResourceId)
        const request = beginSessionResourceContentRequest(event.sender, sessionId)
        if (!request.isCurrent()) return null
        const remote = yield* Effect.tryPromise({
          try: () => readHostSessionResourceContent(sessionId, resourceId),
          catch: hostReadError,
        })
        if (!remote.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
        const content = remote.content
        if (!content || !request.isCurrent()) return null
        return registerSessionResourceContentReference(
          {
            sessionId,
            resourceId: content.resourceId,
            mimeType: content.mimeType,
            fileName: preferredSessionResourceFileName(rawPreferredFileName) ?? content.fileName,
          },
          event.sender.id,
        )
      }),
  )

  typedHandle(
    'sessions:resources:thumbnail',
    (event, rawSessionId: unknown, rawResourceId: unknown) =>
      Effect.gen(function* () {
        const { sessionId, resourceId } = decodeResourceTarget(rawSessionId, rawResourceId)
        const request = beginSessionResourceContentRequest(event.sender, sessionId)
        if (!request.isCurrent()) return null
        const remote = yield* Effect.tryPromise({
          try: () => readHostSessionResourceThumbnail(sessionId, resourceId),
          catch: hostReadError,
        })
        if (!remote.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
        const thumbnail = remote.thumbnail
        return request.isCurrent() ? thumbnail : null
      }),
  )

  typedHandle(
    'sessions:resources:copy-image',
    (event, rawSessionId: unknown, rawResourceId: unknown) =>
      Effect.gen(function* () {
        const { sessionId, resourceId } = decodeResourceTarget(rawSessionId, rawResourceId)
        const request = beginSessionResourceContentRequest(event.sender, sessionId)
        if (!request.isCurrent()) return yield* Effect.fail(inactiveSessionResourceError())
        const content = yield* readAvailableImageContent(sessionId, resourceId)
        if (!content?.mimeType.toLowerCase().startsWith('image/')) {
          return yield* Effect.fail(new Error('The requested Session image could not be read.'))
        }
        if (!request.isCurrent()) return yield* Effect.fail(inactiveSessionResourceError())
        const written = yield* Effect.promise(() => clipboard.writeImage(content.bytes))
        if (written === 'undecodable') {
          return yield* Effect.fail(new Error('The requested Session image could not be decoded.'))
        }
      }),
  )

  typedHandle(
    'sessions:resources:prepare-attachment',
    (event, rawSessionId: unknown, rawResourceId: unknown, rawPreferredFileName?: unknown) =>
      Effect.gen(function* () {
        const { sessionId, resourceId } = decodeResourceTarget(rawSessionId, rawResourceId)
        const request = beginSessionResourceContentRequest(event.sender, sessionId)
        if (!request.isCurrent()) return yield* Effect.fail(inactiveSessionResourceError())
        // The Session Host reads the image from its own store and writes the copy (ADR 0079).
        const remote = yield* Effect.tryPromise({
          try: () =>
            invokeConfiguredHostUiRaw(
              'sessions:resources:prepare-attachment',
              typeof rawPreferredFileName === 'string'
                ? [sessionId, resourceId, rawPreferredFileName]
                : [sessionId, resourceId],
            ),
          catch: hostReadError,
        })
        if (!remote.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
        const prepared = yield* Effect.try({
          try: () => decodeUnknownOrThrow(preparedAttachmentSchema, remote.result),
          catch: hostReadError,
        })
        if (request.isCurrent()) return prepared
        yield* Effect.tryPromise({
          try: () => invokeConfiguredHostUiRaw('attachments:discard', [prepared]),
          catch: hostReadError,
        })
        return yield* Effect.fail(inactiveSessionResourceError())
      }),
  )
}
