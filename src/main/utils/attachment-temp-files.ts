import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { TIME_UNIT } from '@shared/constants/time'
import { appPaths } from '../desktop-shell/app-paths'
import { randomBytes } from '../adapters/platform/random'
import { createLogger } from '../logger'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { configurePreparedAttachmentRegistry } from './attachment-registry'
import {
  ensureTempAttachmentsDirectory,
  isNamedTempAttachmentDirectory,
} from './attachment-temp-directory'
import { fileModifiedMs } from '../platform/platform-file-errors'

const logger = createLogger('attachments/temp-files')
const MILLISECONDS_PER_HOUR =
  TIME_UNIT.SECONDS_PER_MINUTE * TIME_UNIT.SECONDS_PER_MINUTE * TIME_UNIT.MILLISECONDS_PER_SECOND
const TEMP_ATTACHMENT_RETENTION_MS = TIME_UNIT.HOURS_PER_DAY * MILLISECONDS_PER_HOUR
const TEMP_PROMPT_FILENAME_PREFIX = 'prompt-'
const TEMP_PROMPT_FILENAME_EXTENSION = '.md'
// Every name the app writes into the directory, so the cleanup below can reach it: a prompt's
// markdown and the JPEG the Host decodes a HEIC into. A pasted screenshot or a Session resource
// copy lives in a directory of its own (`writeNamedTempAttachment`), which the cleanup removes
// whole. A name that is not listed here is left alone, so adding a writer means adding its prefix.
const TEMP_ATTACHMENT_FILENAME_PATTERN =
  /^(?:prompt-\d+\.md|(?:attachment|resource)-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[a-z0-9]+)$/u
/** A directory holding one named prompt file (`createTempPromptPath`). */
const TEMP_PROMPT_DIRECTORY_PATTERN = /^prompt-\d+-[0-9a-f]{8}$/u
const TEMP_PROMPT_DIRECTORY_SUFFIX_BYTES = 4
/** Only the app reads a prompt it wrote, as with the image copies. */
const PRIVATE_PROMPT_FILE_MODE = 0o600
const PRIVATE_PROMPT_DIRECTORY_MODE = 0o700

/**
 * Points the prepared-attachment registry at this profile's file. Only the Session Host writes it
 * (ADR 0079); it loads the file on first use and is called again before each use, which changes
 * nothing once it points there.
 */
export function configureHostAttachmentRegistry() {
  configurePreparedAttachmentRegistry(appPaths.userData())
}

function describeUnknownError(error: unknown) {
  return error instanceof Error ? { message: error.message } : { message: String(error) }
}

function buildTempPromptFilename(timestamp: number) {
  return `${TEMP_PROMPT_FILENAME_PREFIX}${String(timestamp)}${TEMP_PROMPT_FILENAME_EXTENSION}`
}

/**
 * The path a prompt attachment is written to. The Host names an attachment after its file, so a
 * prompt with a display name (the composer's `Pasted Text 1.md`) gets a directory of its own to
 * hold a file of exactly that name; without one it is `prompt-<time>.md`.
 */
export async function createTempPromptPath(name: string | undefined, timestamp = Date.now()) {
  const tempAttachmentsDir = await ensureTempAttachmentsDirectory()
  const path = platformPath()
  if (name === undefined) return path.join(tempAttachmentsDir, buildTempPromptFilename(timestamp))
  const directory = path.join(
    tempAttachmentsDir,
    `${TEMP_PROMPT_FILENAME_PREFIX}${String(timestamp)}-${Buffer.from(randomBytes(TEMP_PROMPT_DIRECTORY_SUFFIX_BYTES)).toString('hex')}`,
  )
  await runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      fs.makeDirectory(directory, { recursive: true, mode: PRIVATE_PROMPT_DIRECTORY_MODE }),
    ),
  )
  return path.join(directory, name)
}

/**
 * Writes a long paste as the prompt file the Host prepares. It is written in one piece: 8 MiB,
 * the most a text attachment holds, takes the Host a few milliseconds, so the window shows its
 * own progress and no write progress crosses the connection.
 */
export function writePromptTextFile(filePath: string, text: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      fs.writeFileString(filePath, text, { mode: PRIVATE_PROMPT_FILE_MODE }),
    ),
  )
}

/** Removes a stale copy: its directory whole, or the file. A copy too young or not of its kind stays. */
function removeStaleTempAttachment(filePath: string, isDirectory: boolean, staleBefore: number) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const stats = yield* fs.stat(filePath)
    if (stats.type !== (isDirectory ? 'Directory' : 'File')) return
    if (fileModifiedMs(stats) >= staleBefore) return
    yield* fs.remove(filePath, isDirectory ? { recursive: true, force: true } : undefined)
  })
}

/**
 * Removes the copies the app wrote more than a day ago. The Session Host runs it at start, the
 * only process that writes the directory (ADR 0079), so a copy a draft or a queued Follow-up still
 * points to keeps its file for a day, as before.
 */
export async function cleanupTempAttachments() {
  const tempAttachmentsDir = await ensureTempAttachmentsDirectory()
  await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const entries = yield* fs.readDirectory(tempAttachmentsDir)
      const staleBefore = Date.now() - TEMP_ATTACHMENT_RETENTION_MS
      for (const entry of entries) {
        const isDirectory =
          TEMP_PROMPT_DIRECTORY_PATTERN.test(entry) || isNamedTempAttachmentDirectory(entry)
        if (!isDirectory && !TEMP_ATTACHMENT_FILENAME_PATTERN.test(entry)) continue
        yield* removeStaleTempAttachment(
          path.join(tempAttachmentsDir, entry),
          isDirectory,
          staleBefore,
        ).pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              logger.warn(
                `Failed to clean up stale prompt attachment: ${entry}`,
                describeUnknownError(error),
              ),
            ),
          ),
        )
      }
    }),
  )
}
