import type { KeptChatFolder, OwnedChatFolder } from '@shared/types/chat-folder'

function filesLabel(count: number) {
  return count === 1 ? '1 file' : `${count.toLocaleString('en-US')} files`
}

/**
 * What deleting a Chat does to its folder, for the delete dialog (ADR 0075). `undefined` is a
 * count still on its way; `null` is a Session that works in a folder it does not own.
 */
export function chatFolderFate(folder: OwnedChatFolder | null | undefined) {
  if (folder === undefined) return 'Its folder moves to the Trash.'
  if (folder === null) return 'The folder it works in belongs to another chat and stays.'
  if (folder.fileCount === null) return 'Its folder is already gone.'
  if (folder.fileCount === 0 && !folder.fileCountCapped) {
    return 'Its empty folder moves to the Trash.'
  }
  const files = folder.fileCountCapped
    ? `more than ${filesLabel(folder.fileCount)}`
    : filesLabel(folder.fileCount)
  return `Its folder, with ${files}, moves to the Trash.`
}

/** Where the Chat folders a deletion could not move to the Trash are, or null when none stayed. */
export function keptChatFoldersNotice(kept: readonly KeptChatFolder[]) {
  const [first] = kept
  if (!first) return null
  if (kept.length === 1) {
    return `The chat was deleted, but its folder could not be moved to the Trash. It is still at ${first.path}.`
  }
  return `${String(kept.length)} chat folders could not be moved to the Trash and stayed where they were, such as ${first.path}.`
}
