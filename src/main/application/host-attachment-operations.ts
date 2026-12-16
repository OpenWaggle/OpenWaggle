import type { AttachmentOrigin } from '@shared/types/agent'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { SessionControlAttachmentService } from '../ports/session-control-attachment-service'
import { rememberPreparedAttachment } from '../utils/attachment-registry'
import { assertPromptTextSize } from '../utils/attachment-text-size'
import {
  configureHostAttachmentRegistry,
  createTempPromptPath,
  writePromptTextFile,
} from '../utils/attachment-temp-files'
import { validateRequiredProjectPath } from '../utils/project-path-validation'
import {
  attachmentPathsArgumentSchema,
  attachmentTextArgumentSchema,
  operationIdArgumentSchema,
  projectPathArgumentSchema,
  promptAttachmentNameArgumentSchema,
} from './host-attachment-arguments'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { homeDirectory } from '../adapters/platform/platform-info'

/** Host UI calls come only from the desktop app's local user, who owns what they prepare. */
const DESKTOP_ATTACHMENT_OWNER = 'gui:local-user'

interface HostAttachmentEntry {
  readonly path: string
  readonly origin?: AttachmentOrigin
}

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

/**
 * Prepares files in the Session Host, which binds a message only to attachments it prepared
 * itself (#465), and records each in the prepared-attachment registry, which only the Host writes
 * (ADR 0079).
 */
export function prepareHostAttachments(input: {
  readonly baseDirectory: string
  readonly entries: readonly HostAttachmentEntry[]
  /** For a Chat: a type the reader refuses is taken as a copy-only `file` (ADR 0076). */
  readonly forChat?: boolean
}) {
  return Effect.gen(function* () {
    const service = yield* SessionControlAttachmentService
    const attachments = yield* service.prepare({
      baseDirectory: input.baseDirectory,
      entries: input.entries,
      ownerCallerId: DESKTOP_ATTACHMENT_OWNER,
      requestId: globalThis.crypto.randomUUID(),
      ...(input.forChat ? { forChat: true } : {}),
    })
    configureHostAttachmentRegistry()
    for (const attachment of attachments) {
      yield* Effect.tryPromise({
        try: () => rememberPreparedAttachment(attachment, attachment.path),
        catch: toError,
      })
    }
    return [...attachments]
  })
}

/** Files the person picked, dropped or pasted by path, for a Session of a project. */
export function prepareProjectAttachmentsOperation(rawProjectPath: unknown, rawPaths: unknown) {
  return Effect.gen(function* () {
    const requestedProjectPath = yield* decodeSessionOperationArgument(
      projectPathArgumentSchema,
      rawProjectPath,
    )
    const paths = yield* decodeSessionOperationArgument(attachmentPathsArgumentSchema, rawPaths)
    const projectPath = yield* validateRequiredProjectPath(requestedProjectPath)
    return yield* prepareHostAttachments({
      baseDirectory: projectPath,
      entries: paths.map((filePath) => ({ path: filePath })),
    })
  })
}

/**
 * A Chat has no project to resolve paths against (ADR 0076); the paths the window sends are the
 * absolute ones of picked, dropped and pasted files, so the Host's home folder stands in.
 */
export function prepareChatAttachmentsOperation(rawPaths: unknown) {
  return Effect.gen(function* () {
    const paths = yield* decodeSessionOperationArgument(attachmentPathsArgumentSchema, rawPaths)
    return yield* prepareHostAttachments({
      baseDirectory: homeDirectory(),
      entries: paths.map((filePath) => ({ path: filePath })),
      forChat: true,
    })
  })
}

/**
 * A long paste the composer turned into a file: the Host writes it under the composer's label,
 * so the sent message shows the chip's name, and prepares it.
 */
export function prepareTextAttachmentOperation(
  rawText: unknown,
  rawOperationId: unknown,
  rawName?: unknown,
) {
  const path = platformPath()
  return Effect.gen(function* () {
    const text = yield* decodeSessionOperationArgument(attachmentTextArgumentSchema, rawText)
    yield* decodeSessionOperationArgument(operationIdArgumentSchema, rawOperationId)
    const name =
      rawName === undefined
        ? undefined
        : yield* decodeSessionOperationArgument(promptAttachmentNameArgumentSchema, rawName)
    yield* Effect.try({ try: () => assertPromptTextSize(text), catch: toError })

    const filePath = yield* Effect.tryPromise({
      try: async () => {
        const target = await createTempPromptPath(name)
        await writePromptTextFile(target, text)
        const stats = await runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.stat(target)))
        if (stats.type !== 'File') {
          throw new Error(`Temporary prompt attachment is not a file: ${path.basename(target)}`)
        }
        return target
      },
      catch: toError,
    })
    const attachments = yield* prepareHostAttachments({
      baseDirectory: path.dirname(filePath),
      entries: [{ path: filePath, origin: 'auto-paste-text' }],
    })
    const attachment = attachments[0]
    if (!attachment) {
      return yield* Effect.fail(new Error('Generated attachment preparation returned no file.'))
    }
    return attachment
  })
}
