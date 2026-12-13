import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { appPaths } from '../desktop-shell/app-paths'

/**
 * The directory the Session Host writes copies of attachments the app produced itself into
 * (ADR 0079): a pasted image or a Session resource copy
 * (`application/host-image-attachment-operations.ts`), the JPEG a HEIC is decoded into
 * (`utils/attachment-preparation.ts`) and a prompt written from long text
 * (`utils/attachment-temp-files.ts`). The window writes none of them.
 */
const TEMP_ATTACHMENTS_DIRECTORY_NAME = 'temp-attachments'

export async function ensureTempAttachmentsDirectory() {
  const tempAttachmentsDir = path.join(appPaths.userData(), TEMP_ATTACHMENTS_DIRECTORY_NAME)
  await fs.mkdir(tempAttachmentsDir, { recursive: true })
  return tempAttachmentsDir
}

/** Private to the app, like every copy the Host writes here. */
const PRIVATE_ATTACHMENT_FILE_MODE = 0o600

/**
 * Writes the JPEG the Host decodes a HEIC into, and answers the path the attachment then owns:
 * hydration re-reads that path and checks it against `sizeBytes`. Its `attachment-` prefix tells
 * it apart in a support log from the `resource-<uuid>/` copies of pasted and resource images.
 */
export async function writeTempAttachment(
  bytes: Uint8Array,
  extension: string,
  prefix: 'attachment',
) {
  const directory = await ensureTempAttachmentsDirectory()
  const filePath = path.join(directory, `${prefix}-${randomUUID()}${extension}`)
  await fs.writeFile(filePath, bytes, { flag: 'wx', mode: PRIVATE_ATTACHMENT_FILE_MODE })
  return filePath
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
export async function writeNamedTempAttachment(
  bytes: Uint8Array,
  fileName: string,
  prefix: 'resource',
) {
  const directory = path.join(await ensureTempAttachmentsDirectory(), `${prefix}-${randomUUID()}`)
  await fs.mkdir(directory, { mode: PRIVATE_ATTACHMENT_DIRECTORY_MODE })
  const filePath = path.join(directory, fileName)
  try {
    await fs.writeFile(filePath, bytes, { flag: 'wx', mode: PRIVATE_ATTACHMENT_FILE_MODE })
  } catch (cause) {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {})
    throw cause
  }
  return filePath
}
