import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { decodeUnknownOrThrow, Schema, SchemaCheck } from '@shared/schema'
import { preparedAttachmentSchema } from '@shared/schemas/validation'
import * as Effect from 'effect/Effect'
import { withArgumentRefusal } from '../application/host-ui-argument-schemas'
import { decodeSessionOperationArgument } from '../application/host-ui-session-operation-validation'
import { appPaths } from '../desktop-shell/app-paths'
import { createLogger } from '../logger'
import { configurePreparedAttachmentRegistry } from '../utils/attachment-registry'
import {
  discardRegisteredImageAttachment,
  prepareRegisteredImageAttachmentFromBytes,
} from './attachment-preparation'
import {
  cleanupTempAttachments,
  createTempPromptPath,
  TEXT_ATTACHMENT_MAX_SIZE_MB,
  writePromptTextFileWithProgress,
} from './attachment-temp-files'
import { prepareAttachmentsThroughHost } from './host-attachment-preparation'
import { validateRequiredProjectPath } from './project-path-validation'
import { typedHandle } from './typed-ipc'

export {
  discardRegisteredImageAttachment,
  prepareRegisteredAttachment,
  prepareRegisteredImageAttachmentFromBytes,
} from './attachment-preparation'

const logger = createLogger('ipc/attachments')

/*
 * Each positional argument is decoded with its own schema, and a refusal is the one message
 * that names it. The channel map keeps the labelled argument tuples, which a schema cannot carry.
 */
const projectPathArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
  'Project path must be a non-empty string.',
)
const attachmentPathsArgumentSchema = withArgumentRefusal(
  Schema.Array(Schema.String).pipe(Schema.check(SchemaCheck.maxItems(ATTACHMENT.MAX_COUNT))),
  `Attachment paths must be a list of at most ${String(ATTACHMENT.MAX_COUNT)} file paths.`,
)
/** The longest file name common file systems (ext4, APFS, NTFS in UTF-8) accept. */
const MAX_FILE_NAME_BYTES = 255
/**
 * The file name a prompt attachment is written under, which the Host shows as its name: a single
 * Markdown file name of letters, digits, spaces, and `_ . · -`, so it can neither leave its
 * directory nor carry markup into the `[Attachment: …]` line the model reads.
 */
const promptAttachmentNameArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(
    Schema.check(SchemaCheck.pattern(/^[\p{L}\p{N}_·-][\p{L}\p{N}_. ·-]{0,124}\.md$/u)),
    Schema.check(
      Schema.makeFilter((name) => Buffer.byteLength(name, 'utf8') <= MAX_FILE_NAME_BYTES),
    ),
  ),
  'Attachment name must be a Markdown file name of letters, digits, spaces and _ . · -.',
)
const attachmentTextArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
  'Attachment text must be a non-empty string.',
)
/** The bytes a pasted image is made of; the image type itself is checked when it is prepared. */
const attachmentImageBytesArgumentSchema = withArgumentRefusal(
  Schema.Uint8Array,
  'Attachment image bytes must be a byte array.',
)
const attachmentImageFileNameArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(
      Schema.makeFilter((name) => Buffer.byteLength(name, 'utf8') <= MAX_FILE_NAME_BYTES),
    ),
  ),
  'Attachment image name must be a non-empty file name.',
)
/** Empty when the browser could not type the blob; preparation then reads the type from the name. */
const attachmentImageMimeTypeArgumentSchema = withArgumentRefusal(
  Schema.String,
  'Attachment image type must be a media type string.',
)
const operationIdArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
  'Operation ID must be a non-empty string.',
)

function describeUnknownError(error: unknown) {
  if (error instanceof Error) {
    return { message: error.message }
  }

  return { message: String(error) }
}

export { hydrateAttachmentSources } from '../utils/attachment-hydration'

function registerPrepareAttachmentHandler() {
  typedHandle('attachments:prepare', (_event, rawProjectPath: unknown, rawPaths: unknown) =>
    Effect.gen(function* () {
      const requestedProjectPath = yield* decodeSessionOperationArgument(
        projectPathArgumentSchema,
        rawProjectPath,
      )
      const paths = yield* decodeSessionOperationArgument(attachmentPathsArgumentSchema, rawPaths)

      const projectPath = yield* validateRequiredProjectPath(requestedProjectPath)
      return yield* prepareAttachmentsThroughHost(
        projectPath,
        paths.map((filePath) => ({ path: filePath })),
      )
    }),
  )
}

/**
 * A Chat has no project to resolve paths against (ADR 0076); the paths a window sends are the
 * absolute ones of picked, dropped and pasted files, so the home folder stands in.
 */
function registerPrepareChatAttachmentHandler() {
  typedHandle('attachments:prepare-for-chat', (_event, rawPaths: unknown) =>
    Effect.gen(function* () {
      const paths = yield* decodeSessionOperationArgument(attachmentPathsArgumentSchema, rawPaths)
      return yield* prepareAttachmentsThroughHost(
        os.homedir(),
        paths.map((filePath) => ({ path: filePath })),
        { forChat: true },
      )
    }),
  )
}

function registerPrepareFromTextAttachmentHandler() {
  typedHandle(
    'attachments:prepare-from-text',
    (_event, rawText: unknown, rawOperationId: unknown, rawName?: unknown) =>
      Effect.gen(function* () {
        const text = yield* decodeSessionOperationArgument(attachmentTextArgumentSchema, rawText)
        const operationId = yield* decodeSessionOperationArgument(
          operationIdArgumentSchema,
          rawOperationId,
        )
        const name =
          rawName === undefined
            ? undefined
            : yield* decodeSessionOperationArgument(promptAttachmentNameArgumentSchema, rawName)
        const sizeBytes = Buffer.byteLength(text, 'utf8')
        if (sizeBytes > ATTACHMENT.MAX_SIZE_BYTES) {
          return yield* Effect.fail(
            new Error(`Generated attachment exceeds ${String(TEXT_ATTACHMENT_MAX_SIZE_MB)} MB.`),
          )
        }

        // Named after the composer's label, so the sent message shows the chip's name.
        const filePath = yield* Effect.promise(() => createTempPromptPath(name))
        const fileName = path.basename(filePath)

        yield* Effect.promise(() => writePromptTextFileWithProgress(filePath, text, operationId))
        const stats = yield* Effect.promise(() => fs.stat(filePath))
        if (!stats.isFile()) {
          return yield* Effect.fail(
            new Error(`Temporary prompt attachment is not a file: ${fileName}`),
          )
        }

        const attachments = yield* prepareAttachmentsThroughHost(process.cwd(), [
          { path: filePath, origin: 'auto-paste-text' },
        ])
        const attachment = attachments[0]
        if (!attachment) {
          return yield* Effect.fail(new Error('Generated attachment preparation returned no file.'))
        }
        return attachment
      }),
  )
}

function registerPrepareImageFromBytesAttachmentHandler() {
  typedHandle(
    'attachments:prepare-image-from-bytes',
    (_event, rawBytes: unknown, rawFileName: unknown, rawMimeType: unknown) =>
      Effect.gen(function* () {
        const bytes = yield* decodeSessionOperationArgument(
          attachmentImageBytesArgumentSchema,
          rawBytes,
        )
        const fileName = yield* decodeSessionOperationArgument(
          attachmentImageFileNameArgumentSchema,
          rawFileName,
        )
        const mimeType = yield* decodeSessionOperationArgument(
          attachmentImageMimeTypeArgumentSchema,
          rawMimeType,
        )
        return yield* Effect.promise(() =>
          prepareRegisteredImageAttachmentFromBytes({ bytes, fileName, mimeType }),
        )
      }),
  )
}

function registerDiscardAttachmentHandler() {
  typedHandle('attachments:discard', (_event, rawAttachment: unknown) =>
    Effect.gen(function* () {
      const attachment = decodeUnknownOrThrow(preparedAttachmentSchema, rawAttachment)
      yield* Effect.promise(() => discardRegisteredImageAttachment(attachment))
    }),
  )
}

export function registerAttachmentHandlers() {
  configurePreparedAttachmentRegistry(appPaths.userData())
  void cleanupTempAttachments().catch((error: unknown) => {
    logger.warn('Temp prompt attachment cleanup failed during startup', describeUnknownError(error))
  })

  registerPrepareAttachmentHandler()
  registerPrepareChatAttachmentHandler()
  registerPrepareFromTextAttachmentHandler()
  registerPrepareImageFromBytesAttachmentHandler()
  registerDiscardAttachmentHandler()
}
