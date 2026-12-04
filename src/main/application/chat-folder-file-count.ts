import { opendir } from 'node:fs/promises'
import path from 'node:path'

/** Where counting a Chat folder's files stops: the delete dialog then says "more than". */
export const CHAT_FOLDER_FILE_COUNT_LIMIT = 10_000

function isMissing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/**
 * The files in `folder`, in every folder down, up to `limit`. Symbolic links count as files and
 * are not followed. Null when the folder is gone.
 */
export async function countChatFolderFiles(folder: string, limit = CHAT_FOLDER_FILE_COUNT_LIMIT) {
  const pending = [folder]
  let fileCount = 0
  for (let directory = pending.pop(); directory !== undefined; directory = pending.pop()) {
    let entries
    try {
      entries = await opendir(directory)
    } catch (error) {
      // The folder itself gone means there is nothing to trash; a subfolder gone mid-count is skipped.
      if (isMissing(error)) {
        if (directory === folder) return null
        continue
      }
      throw error
    }
    for await (const entry of entries) {
      if (entry.isDirectory()) {
        pending.push(path.join(directory, entry.name))
        continue
      }
      fileCount += 1
      if (fileCount > limit) return { fileCount: limit, fileCountCapped: true }
    }
  }
  return { fileCount, fileCountCapped: false }
}
