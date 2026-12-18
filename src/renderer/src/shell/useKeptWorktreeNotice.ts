import { useEffect } from 'react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { keptWorktreesNotice } from '@/features/sessions/lib'
import { announceKeptFolder } from '@/shared/lib/kept-folder-toast'
import { useUIStore } from '@/shell/ui-store'

const logger = createRendererLogger('kept-worktrees')

/**
 * Claims the worktrees the Host kept, names them, then says so: until then the Host keeps them,
 * so a reload between the claim and the toast hands them to the next claim (#634). Another
 * window that claimed them first wins.
 */
async function claimAndAnnounce() {
  try {
    const { claimId, kept } = await api.claimKeptWorktreeNotices()
    if (claimId === null) return
    announceKeptFolder(useUIStore.getState(), keptWorktreesNotice(kept), kept[0]?.path)
    await api.acknowledgeKeptWorktreeNotices(claimId)
  } catch (error) {
    logger.warn('Could not read the worktrees a Session deletion kept', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * Says once where a worktree is that Session deletion recovery kept because its project folder no
 * longer exists (#634). Recovery runs when the Host starts, before any window connects, so the Host
 * holds them until a window claims them: when it opens, whenever the Host keeps another, and when
 * the window resyncs with a Host that started again while it stayed open.
 */
export function useKeptWorktreeNotice() {
  useEffect(() => {
    void claimAndAnnounce()
    const unsubscribeEvents = api.onSessionHostEvent((event) => {
      if (event.payload.kind === 'session-deletion-kept-worktree') void claimAndAnnounce()
    })
    const unsubscribeResync = api.onSessionHostResyncRequired(() => void claimAndAnnounce())
    return () => {
      unsubscribeEvents()
      unsubscribeResync()
    }
  }, [])
}
