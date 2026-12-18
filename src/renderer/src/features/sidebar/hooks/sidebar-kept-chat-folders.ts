import type { KeptChatFolder, KeptWorktree } from '@shared/types/chat-folder'
import { keptChatFoldersNotice, keptWorktreesNotice } from '@/features/sessions/lib'
import { announceKeptFolder, type KeptFolderToasts } from '@/shared/lib/kept-folder-toast'

interface DeletionAftermath {
  /** Chat folders the Trash refused, which stay where they were (ADR 0076). */
  readonly keptChatFolders: readonly KeptChatFolder[]
  /** Worktrees whose project folder no longer exists, which stay where they were (#634). */
  readonly keptWorktrees: readonly KeptWorktree[]
  /** Another notice of the same deletion, such as saved notes it could not delete. */
  readonly otherNotice?: string | null
}

/**
 * Says where the folders a deletion left on disk are, until dismissed, with a way to find the
 * first. The shell shows one toast at a time, so every notice of one deletion is one toast: a
 * second would hide the first's path.
 */
export function announceDeletionAftermath(toasts: KeptFolderToasts, aftermath: DeletionAftermath) {
  const notices = [
    keptChatFoldersNotice(aftermath.keptChatFolders),
    keptWorktreesNotice(aftermath.keptWorktrees),
    aftermath.otherNotice ?? null,
  ].filter((notice) => notice !== null)
  const firstPath = aftermath.keptChatFolders[0]?.path ?? aftermath.keptWorktrees[0]?.path
  if (firstPath === undefined) {
    if (notices[0] !== undefined) toasts.showToast(notices[0])
    return
  }
  announceKeptFolder(toasts, notices.join(' '), firstPath)
}
