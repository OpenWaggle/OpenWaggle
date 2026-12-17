import type { SessionId } from '@shared/types/brand'
import type { KeptChatFolder, KeptWorktree } from '@shared/types/chat-folder'

/**
 * What deleting Sessions left on disk, gathered as each deletion answers: Chat folders the Trash
 * refused or another Session works in (ADR 0076), and worktrees whose project folder is gone
 * (#634). `fields` answers them as a deletion result carries them, without an empty worktree list.
 */
export function keptByDeletion() {
  const keptChatFolders: KeptChatFolder[] = []
  const keptWorktrees: KeptWorktree[] = []
  return {
    record(
      sessionId: SessionId,
      kept: {
        readonly keptChatFolderPath: string | null
        readonly keptWorktreePath: string | null
      },
    ) {
      if (kept.keptChatFolderPath !== null) {
        keptChatFolders.push({ sessionId, path: kept.keptChatFolderPath })
      }
      if (kept.keptWorktreePath !== null) {
        keptWorktrees.push({ sessionId, path: kept.keptWorktreePath })
      }
    },
    add(kept: {
      readonly keptChatFolders: readonly KeptChatFolder[]
      readonly keptWorktrees?: readonly KeptWorktree[]
    }) {
      keptChatFolders.push(...kept.keptChatFolders)
      keptWorktrees.push(...(kept.keptWorktrees ?? []))
    },
    fields() {
      return {
        keptChatFolders: [...keptChatFolders],
        ...(keptWorktrees.length === 0 ? {} : { keptWorktrees: [...keptWorktrees] }),
      }
    },
  }
}
