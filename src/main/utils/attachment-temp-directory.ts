import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { appPaths } from '../desktop-shell/app-paths'
import { runPlatformEffect } from '../platform/platform-services'

/**
 * The directory the Session Host writes copies of attachments the app produced itself into
 * (ADR 0079): a pasted image or a Session resource copy
 * (`application/host-image-attachment-operations.ts`), the JPEG a HEIC is decoded into
 * (`utils/attachment-preparation.ts`) and a prompt written from long text
 * (`utils/attachment-temp-files.ts`). The window writes none of them.
 */
const TEMP_ATTACHMENTS_DIRECTORY_NAME = 'temp-attachments'

function tempAttachmentsDirectory() {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = path.join(appPaths.userData(), TEMP_ATTACHMENTS_DIRECTORY_NAME)
    yield* fs.makeDirectory(directory, { recursive: true })
    return directory
  })
}

export function ensureTempAttachmentsDirectory() {
  return runPlatformEffect(tempAttachmentsDirectory())
}

/** Private to the app, like every copy the Host writes here. */
const PRIVATE_ATTACHMENT_FILE_MODE = 0o600

/**
 * Writes the JPEG the Host decodes a HEIC into, and answers the path the attachment then owns:
 * hydration re-reads that path and checks it against `sizeBytes`. Its `attachment-` prefix tells
 * it apart in a support log from the `resource-<uuid>/` copies of pasted and resource images.
 */
export function writeTempAttachment(bytes: Uint8Array, extension: string, prefix: 'attachment') {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* tempAttachmentsDirectory()
      const filePath = path.join(
        directory,
        `${prefix}-${globalThis.crypto.randomUUID()}${extension}`,
      )
      yield* fs.writeFile(filePath, bytes, { flag: 'wx', mode: PRIVATE_ATTACHMENT_FILE_MODE })
      return filePath
    }),
  )
}

/** Only the app reads a directory a named copy lives in. */
const PRIVATE_ATTACHMENT_DIRECTORY_MODE = 0o700
const NAMED_TEMP_ATTACHMENT_DIRECTORY_PATTERN =
  /^(?:attachment|resource)-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u

/** Whether a temp-attachments entry is a directory `writeNamedTempAttachment` made. */
export function isNamedTempAttachmentDirectory(name: string) {
  return NAMED_TEMP_ATTACHMENT_DIRECTORY_PATTERN.test(name)
}

/**
 * Writes a copy the Session Host prepares, in a directory of its own so the file carries the name
 * the person sees: the Host names an attachment after its file (as `createTempPromptPath` does for
 * a named prompt). The directory is `<prefix>-<uuid>`, which the temp cleanup knows.
 */
export function writeNamedTempAttachment(bytes: Uint8Array, fileName: string, prefix: 'resource') {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = path.join(
        yield* tempAttachmentsDirectory(),
        `${prefix}-${globalThis.crypto.randomUUID()}`,
      )
      yield* fs.makeDirectory(directory, { mode: PRIVATE_ATTACHMENT_DIRECTORY_MODE })
      const filePath = path.join(directory, fileName)
      yield* fs
        .writeFile(filePath, bytes, { flag: 'wx', mode: PRIVATE_ATTACHMENT_FILE_MODE })
        .pipe(
          Effect.tapError(() =>
            fs.remove(directory, { recursive: true, force: true }).pipe(Effect.ignore),
          ),
        )
      return filePath
    }),
  )
}
