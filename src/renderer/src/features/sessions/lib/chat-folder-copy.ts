import type { KeptChatFolder, KeptWorktree, OwnedChatFolder } from '@shared/types/chat-folder'

function filesLabel(count: number) {
  return count === 1 ? '1 file' : `${count.toLocaleString('en-US')} files`
}

/**
 * What deleting a Chat does to its folder, for the delete dialog (ADR 0076). `undefined` is a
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

/** The folder's own name, the last part of its path. */
function folderName(path: string) {
  return (
    path
      .split(/[\\/]/u)
      .filter((part) => part.length > 0)
      .at(-1) ?? path
  )
}

/**
 * What deleting a Session moved out of Chats does to the Chat folder it still owns (ADR 0076). Its
 * working folder is now the project's, so "its folder" would read as the project: the folder is
 * named, and the project's files are said to stay. `undefined` is a count still on its way.
 */
export function movedChatFolderFate(folder: OwnedChatFolder | undefined) {
  const projectStays = "The project's files stay."
  if (folder === undefined) {
    return `The chat folder it started in moves to the Trash. ${projectStays}`
  }
  const named = `The chat folder it started in, “${folderName(folder.path)}”,`
  if (folder.fileCount === null) return `${named} is already gone. ${projectStays}`
  if (folder.fileCount === 0 && !folder.fileCountCapped) {
    return `${named} is empty and moves to the Trash. ${projectStays}`
  }
  const files = folder.fileCountCapped
    ? `more than ${filesLabel(folder.fileCount)}`
    : filesLabel(folder.fileCount)
  return `${named} with ${files}, moves to the Trash. ${projectStays}`
}

/**
 * Where the Chat folders a deletion could not move to the Trash are, or null when none stayed. The
 * deleted Session may have moved out of Chats (ADR 0076), so the sentence does not call it a chat.
 */
export function keptChatFoldersNotice(kept: readonly KeptChatFolder[]) {
  const [first] = kept
  if (!first) return null
  if (kept.length === 1) {
    return `Deleted, but the chat folder could not be moved to the Trash. It is still at ${first.path}.`
  }
  return `${String(kept.length)} chat folders could not be moved to the Trash and stayed where they were, such as ${first.path}.`
}

/**
 * Where the worktrees a deletion kept because their project folder no longer exists are (#634),
 * or null when none stayed. Git cannot check them without their repository, so the person does.
 */
export function keptWorktreesNotice(kept: readonly KeptWorktree[]) {
  const [first] = kept
  if (!first) return null
  if (kept.length === 1) {
    return `The worktree at ${first.path} was kept because its project folder no longer exists. Delete it yourself once you have checked it.`
  }
  return `${String(kept.length)} worktrees were kept because their project folders no longer exist, such as ${first.path}. Delete them yourself once you have checked them.`
}
