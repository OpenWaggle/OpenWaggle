import type { KeptWorktree } from '@shared/types/chat-folder'
import { publishSessionHostEvent } from './session-host-events'

/**
 * The worktrees that Session deletion recovery kept because their project folder no longer exists
 * (#634), held until a window claims them. Recovery runs before the Host listens, so no window
 * has subscribed yet, and a new subscription does not replay events published before it: an event
 * alone would be lost. Each one is claimed once, by one window, and held only while this Host runs.
 */
const held: KeptWorktree[] = []

/** Holds `kept` for the next window to claim, and tells the windows already subscribed. */
export function holdKeptWorktreeNotice(kept: KeptWorktree) {
  held.push(kept)
  publishSessionHostEvent({
    kind: 'session-deletion-kept-worktree',
    deletedSessionId: kept.sessionId,
    worktreePath: kept.path,
  })
}

/** The worktrees held so far, which are no longer held: the caller says where they are. */
export function claimKeptWorktreeNotices() {
  return held.splice(0)
}
