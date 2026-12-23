/**
 * The questions the Session Host has asked about note links and not had answered (Q53 review).
 * A `needs-approval` answer carries a token minted here for one note, extension and scheme. Allow
 * must send it back, once, within `NOTE_LINK_APPROVAL_TTL_MS`; the Host then checks the note's
 * link still has that scheme before it saves anything. So an Allow saves only what the person was
 * shown, and a renderer cannot save an Allow it was never asked for. Tokens live in the Host's
 * memory only: a restart asks again.
 */
export const NOTE_LINK_APPROVAL_TTL_MS = 5 * 60_000
/** More open questions than a person answers at once; the oldest is dropped past it. */
export const MAX_PENDING_APPROVALS = 32

export interface NoteLinkApprovalSubject {
  readonly noteId: string
  /** The package the link belongs to, by scope and ID (`noteLinkAllowKey`). */
  readonly allowKey: string
  readonly scheme: string
}

interface PendingApproval extends NoteLinkApprovalSubject {
  readonly expiresAt: number
}

export interface NoteLinkApprovals {
  /** A new token for the question about `subject`. */
  readonly mint: (subject: NoteLinkApprovalSubject, now: number) => string
  /**
   * Whether `token` is a live question about exactly `subject`. Either way the token is spent: a
   * second Allow with it, or one after a mismatch, is asked again.
   */
  readonly redeem: (token: string, subject: NoteLinkApprovalSubject, now: number) => boolean
  /** How many questions are still open; a mint drops the expired ones first. */
  readonly openCount: () => number
}

export function createNoteLinkApprovals() {
  const pending = new Map<string, PendingApproval>()
  const approvals: NoteLinkApprovals = {
    mint: (subject, now) => {
      for (const [token, approval] of pending) {
        if (approval.expiresAt <= now) pending.delete(token)
      }
      while (pending.size >= MAX_PENDING_APPROVALS) {
        const oldest = pending.keys().next()
        if (oldest.done === true) break
        pending.delete(oldest.value)
      }
      const token = globalThis.crypto.randomUUID()
      pending.set(token, { ...subject, expiresAt: now + NOTE_LINK_APPROVAL_TTL_MS })
      return token
    },
    redeem: (token, subject, now) => {
      const approval = pending.get(token)
      pending.delete(token)
      return (
        approval !== undefined &&
        approval.expiresAt > now &&
        approval.noteId === subject.noteId &&
        approval.allowKey === subject.allowKey &&
        approval.scheme === subject.scheme
      )
    },
    openCount: () => pending.size,
  }
  return approvals
}
