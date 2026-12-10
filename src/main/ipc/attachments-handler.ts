import { PERCENT_BASE } from '@shared/constants/math'
import * as Effect from 'effect/Effect'
import { assertImageAttachmentSize, imageAttachmentCopyName } from '../utils/attachment-image-copy'
import { assertPromptTextSize } from '../utils/attachment-text-size'
import { broadcastToWindows } from '../utils/broadcast'
import { relayPastedImageToHost } from './attachment-image-relay'
import { hostHandle, RelayedHostResult, relayingHandle } from './typed-ipc'

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

/**
 * The window reports a long paste's progress itself: the Session Host writes the file in one
 * piece in a few milliseconds, so what the chip waits for is the call, not the write.
 */
function reportTextProgress(rawText: unknown, rawOperationId: unknown, done: boolean) {
  if (typeof rawText !== 'string' || typeof rawOperationId !== 'string') return
  const totalBytes = Buffer.byteLength(rawText, 'utf8')
  broadcastToWindows('attachments:prepare-from-text-progress', {
    operationId: rawOperationId,
    bytesWritten: done ? totalBytes : 0,
    totalBytes,
    progressPercent: done ? PERCENT_BASE : 0,
    stage: done ? 'completed' : 'writing',
  })
}

function registerPrepareImageFromBytesHandler() {
  relayingHandle(
    'attachments:prepare-image-from-bytes',
    (_event, rawBytes: unknown, fileName, mimeType) =>
      Effect.gen(function* () {
        if (!(rawBytes instanceof Uint8Array)) {
          return yield* Effect.fail(new Error('Attachment image bytes must be a byte array.'))
        }
        // Refused before any part is sent, with the message the Host gives: an image too large,
        // or of a type the Host does not prepare, never sends up to 100 MiB first.
        yield* Effect.try({
          try: () => {
            assertImageAttachmentSize(
              rawBytes.byteLength,
              typeof fileName === 'string' ? fileName : 'image',
            )
            if (typeof fileName === 'string' && typeof mimeType === 'string') {
              imageAttachmentCopyName({ fileName, mimeType })
            }
          },
          catch: toError,
        })
        const result = yield* Effect.tryPromise({
          try: () => relayPastedImageToHost(rawBytes, fileName, mimeType),
          catch: toError,
        })
        return new RelayedHostResult(result)
      }),
  )
}

/**
 * Attachments are machine work: the Session Host reads picked files, writes the copies of pasted
 * text and images, and keeps the prepared-attachment registry (ADR 0079). The window relays.
 */
export function registerAttachmentHandlers() {
  hostHandle('attachments:prepare')
  hostHandle('attachments:prepare-for-chat')
  hostHandle('attachments:prepare-from-text', {
    prepareRemoteArgs: (_event, ...args) => {
      // Refused here, as before, so a large paste is never sent whole to the Host.
      if (typeof args[0] === 'string') assertPromptTextSize(args[0])
      reportTextProgress(args[0], args[1], false)
      return args
    },
    afterRemote: (_result, text, operationId) =>
      Effect.sync(() => reportTextProgress(text, operationId, true)),
  })
  registerPrepareImageFromBytesHandler()
  hostHandle('attachments:discard')
}
