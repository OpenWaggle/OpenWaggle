import type { KeptWorktree, KeptWorktreeClaim } from '@shared/types/chat-folder'
import { publishSessionHostEvent } from './session-host-events'

/**
 * How long a window has to say it named the worktrees it claimed. Past it they are held again and
 * the windows are told again, so a window that reloaded or closed between the claim and the toast
 * does not lose them (#634).
 */
const CLAIM_LEASE_MS = 30_000

/**
 * The worktrees that Session deletion recovery kept because their project folder no longer exists
 * (#634), held until a window names them. Recovery runs before the Host listens, so no window
 * has subscribed yet, and a new subscription does not replay events published before it: an event
 * alone would be lost. One window claims them at a time, and they go only once it acknowledges
 * the claim. They are held only while this Host runs.
 */
const held: KeptWorktree[] = []
const claims = new Map<string, { readonly kept: KeptWorktree[]; readonly lease: NodeJS.Timeout }>()

function announce(kept: KeptWorktree) {
  publishSessionHostEvent({
    kind: 'session-deletion-kept-worktree',
    deletedSessionId: kept.sessionId,
    worktreePath: kept.path,
  })
}

/** Holds `kept` for the next window to claim, and tells the windows already subscribed. */
export function holdKeptWorktreeNotice(kept: KeptWorktree) {
  held.push(kept)
  announce(kept)
}

/** A claim the window did not acknowledge in time: hold its worktrees again and say so again. */
function releaseClaim(claimId: string) {
  const claim = claims.get(claimId)
  if (claim === undefined) return
  claims.delete(claimId)
  held.unshift(...claim.kept)
  for (const kept of claim.kept) announce(kept)
}

/**
 * The worktrees held so far, for the caller to name. Another window gets none of them until the
 * claim's lease runs out, and they stay held until `acknowledgeKeptWorktreeNotices` says they
 * were named.
 */
export function claimKeptWorktreeNotices() {
  if (held.length === 0) return { claimId: null, kept: [] } satisfies KeptWorktreeClaim
  const claimId = globalThis.crypto.randomUUID()
  const kept = held.splice(0)
  const lease = setTimeout(() => releaseClaim(claimId), CLAIM_LEASE_MS)
  lease.unref()
  claims.set(claimId, { kept, lease })
  return { claimId, kept } satisfies KeptWorktreeClaim
}

/**
 * The window named the worktrees of `claimId`: they are no longer held. False when the claim's
 * lease ran out first, so they were held again and another window may name them.
 */
export function acknowledgeKeptWorktreeNotices(claimId: string) {
  const claim = claims.get(claimId)
  if (claim === undefined) return false
  clearTimeout(claim.lease)
  claims.delete(claimId)
  return true
}
