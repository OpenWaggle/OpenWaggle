import * as FileSystem from 'effect/FileSystem'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { failureCode } from '../platform/platform-file-errors'

/** Where counting a Chat folder's files stops: the delete dialog then says "more than". */
export const CHAT_FOLDER_FILE_COUNT_LIMIT = 10_000

/** What reading a folder fails with when it is gone. */
const MISSING = new Set(['ENOENT'])
/** What reading a subfolder fails with when it is gone or the person may not read it. */
const SKIPPED_SUBFOLDER = new Set(['ENOENT', 'EACCES', 'EPERM'])

/** The entries of `directory`, or null when reading it fails with one of `skipped`. */
async function entriesOf(directory: string, skipped: ReadonlySet<unknown>) {
  try {
    return await runPlatformEffect(
      FileSystem.FileSystem.use((fs) => fs.readDirectoryEntries(directory)),
    )
  } catch (error) {
    if (skipped.has(failureCode(error))) return null
    throw error
  }
}

/**
 * Adds the files under `directory` to `count`. Once the count passes `limit` nothing more is read,
 * so a huge folder costs no more than the limit. A subfolder gone mid-count, or one the person may
 * not read, is skipped and the rest counted.
 */
async function countInto(directory: string, count: { files: number }, limit: number) {
  const path = platformPath()
  if (count.files > limit) return
  const entries = (await entriesOf(directory, SKIPPED_SUBFOLDER)) ?? []
  const subfolders = entries
    .filter((entry) => entry.type === 'Directory')
    .map((entry) => path.join(directory, entry.name))
  count.files += entries.length - subfolders.length
  await Promise.all(subfolders.map((subfolder) => countInto(subfolder, count, limit)))
}

/**
 * The files in `folder`, in every folder down, up to `limit`. Symbolic links count as files and
 * are not followed. Null when the folder is gone; rejects when the folder itself cannot be read.
 */
export async function countChatFolderFiles(folder: string, limit = CHAT_FOLDER_FILE_COUNT_LIMIT) {
  if ((await entriesOf(folder, MISSING)) === null) return null
  const count = { files: 0 }
  await countInto(folder, count, limit)
  if (count.files > limit) return { fileCount: limit, fileCountCapped: true }
  return { fileCount: count.files, fileCountCapped: false }
}
