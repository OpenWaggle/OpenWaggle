import type { KeptChatFolder, KeptWorktree } from '@shared/types/chat-folder'
import { keptChatFoldersNotice, keptWorktreesNotice } from '@/features/sessions/lib'
import { announceKeptFolder, type KeptFolderToasts } from '@/shared/lib/kept-folder-toast'

/**
 * A Chat folder the Trash refused stays where it was (ADR 0076): say where, until dismissed, with
 * a way to find it.
 */
export function announceKeptChatFolders(toasts: KeptFolderToasts, kept: readonly KeptChatFolder[]) {
  announceKeptFolder(toasts, keptChatFoldersNotice(kept), kept[0]?.path)
}

/**
 * A worktree whose project folder no longer exists stays where it was (#634): say where, as a
 * kept Chat folder is said.
 */
export function announceKeptWorktrees(toasts: KeptFolderToasts, kept: readonly KeptWorktree[]) {
  announceKeptFolder(toasts, keptWorktreesNotice(kept), kept[0]?.path)
}
