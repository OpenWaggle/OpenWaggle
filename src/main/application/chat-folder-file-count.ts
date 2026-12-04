import { readdir } from 'node:fs/promises'
import path from 'node:path'

/** Where counting a Chat folder's files stops: the delete dialog then says "more than". */
export const CHAT_FOLDER_FILE_COUNT_LIMIT = 10_000

function isMissing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** The entries of `directory`, or null when it is gone. */
async function entriesOf(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

/**
 * Adds the files under `directory` to `count`. Once the count passes `limit` nothing more is read,
 * so a huge folder costs no more than the limit. A subfolder gone mid-count is skipped.
 */
async function countInto(directory: string, count: { files: number }, limit: number) {
  if (count.files > limit) return
  const entries = (await entriesOf(directory)) ?? []
  const subfolders = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(directory, entry.name))
  count.files += entries.length - subfolders.length
  await Promise.all(subfolders.map((subfolder) => countInto(subfolder, count, limit)))
}

/**
 * The files in `folder`, in every folder down, up to `limit`. Symbolic links count as files and
 * are not followed. Null when the folder is gone.
 */
export async function countChatFolderFiles(folder: string, limit = CHAT_FOLDER_FILE_COUNT_LIMIT) {
  if ((await entriesOf(folder)) === null) return null
  const count = { files: 0 }
  await countInto(folder, count, limit)
  if (count.files > limit) return { fileCount: limit, fileCountCapped: true }
  return { fileCount: count.files, fileCountCapped: false }
}
