import type { SessionId } from '@shared/types/brand'
import { useQueryClient } from '@tanstack/react-query'
import {
  renameSession,
  resolveRenamedSessionTitle,
  type SessionRenameTitles,
  useSessionTitleRename,
} from '@/features/session-title'
import { queryKeys } from '@/queries/query-keys'
import { showPendingHiveTitle } from '../state/hive-pending-titles-store'

/**
 * Inline rename for a Hive row. The row reads its title from the Hive tree, which the stores a
 * rename updates do not hold, so the new title shows on the Hive rows from the click until the tree
 * was read again after the Host renamed it, or until the Host refused.
 */
export function useHiveRowRename(sessionId: SessionId, title: string) {
  const queryClient = useQueryClient()

  async function saveRename(id: SessionId, titles: SessionRenameTitles, draft: string) {
    const renamed = resolveRenamedSessionTitle(titles.baseline, draft)
    if (renamed === null) return false
    const stopShowing = showPendingHiveTitle(id, renamed)
    try {
      const saved = await renameSession(id, titles, draft)
      if (saved) await queryClient.invalidateQueries({ queryKey: queryKeys.sessionHives })
      return saved
    } finally {
      stopShowing()
    }
  }

  return useSessionTitleRename(sessionId, title, saveRename)
}
