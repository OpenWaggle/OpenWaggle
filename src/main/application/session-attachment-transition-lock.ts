import * as Effect from 'effect/Effect'

/**
 * The per-Session lock behind `withSessionAttachmentTransition` (`session-attachment-cleanup.ts`):
 * first come, first served, with loans that admit the teardown a holder is waiting on.
 */

/**
 * The loan that admitted a grant: a holder waiting on one Run (`settling-run`, a replacement) or
 * a removal of the Session waiting on all of its Runs (`removal`).
 */
export type SessionAttachmentTransitionLoan = 'settling-run' | 'removal'

interface SessionAttachmentTransitionGrant {
  readonly release: () => void
  /** Set when a holder lent this grant; the holder may be in the middle of its own transition. */
  readonly lentBy?: SessionAttachmentTransitionLoan
}

interface SessionAttachmentTransitionWaiter {
  readonly resume: (effect: Effect.Effect<SessionAttachmentTransitionGrant, Error>) => void
  readonly signal?: AbortSignal
  readonly onAbort?: () => void
  readonly settlingRunId?: string
}

/** Whose teardown a transition is for, so a holder waiting on that work can admit it. */
export interface SettlingWork {
  /** The Run whose teardown this is. */
  readonly settlingRunId?: string
}

interface SessionAttachmentTransitionState {
  locked: boolean
  readonly waiters: SessionAttachmentTransitionWaiter[]
}

const sessionAttachmentTransitions = new Map<string, SessionAttachmentTransitionState>()
/**
 * Session id -> Run id -> open loan count. A transition holder that waits for one Run to settle
 * lends its grant to that Run's teardown, which would otherwise queue behind the holder forever.
 */
const sessionAttachmentTransitionLoans = new Map<string, Map<string, number>>()
/** Session id -> open loans by a removal, which admits every teardown of the Session's own work. */
const sessionRemovalTransitionLoans = new Map<string, number>()
export const releaseBorrowedSessionAttachmentTransition = () => undefined

function transitionCancellationError() {
  return new Error('Pending explicit Waggle run was cancelled.')
}

function removeWaiterAbortListener(waiter: SessionAttachmentTransitionWaiter) {
  if (waiter.signal && waiter.onAbort) {
    waiter.signal.removeEventListener('abort', waiter.onAbort)
  }
}

function removeSessionAttachmentTransitionWaiter(
  state: SessionAttachmentTransitionState,
  waiter: SessionAttachmentTransitionWaiter,
) {
  const index = state.waiters.indexOf(waiter)
  if (index < 0) return false
  state.waiters.splice(index, 1)
  removeWaiterAbortListener(waiter)
  return true
}

function grantNextSessionAttachmentTransition(
  sessionId: string,
  state: SessionAttachmentTransitionState,
) {
  while (state.waiters.length > 0) {
    const waiter = state.waiters.shift()
    if (!waiter) break
    removeWaiterAbortListener(waiter)
    if (waiter.signal?.aborted) {
      waiter.resume(Effect.fail(transitionCancellationError()))
      continue
    }
    state.locked = true
    let released = false
    waiter.resume(
      Effect.succeed({
        release: () => {
          if (released) return
          released = true
          grantNextSessionAttachmentTransition(sessionId, state)
        },
      }),
    )
    return
  }
  state.locked = false
  if (sessionAttachmentTransitions.get(sessionId) === state) {
    sessionAttachmentTransitions.delete(sessionId)
  }
}

function isSettlingWork(work: SettlingWork) {
  return work.settlingRunId !== undefined
}

function borrowedGrant(lentBy: SessionAttachmentTransitionLoan) {
  return { release: releaseBorrowedSessionAttachmentTransition, lentBy }
}

/** The open loan that covers `work`, if any. A removal's covers every teardown. */
function sessionAttachmentTransitionLoanFor(sessionId: string, work: SettlingWork) {
  if (sessionRemovalTransitionLoans.has(sessionId) && isSettlingWork(work)) return 'removal'
  if (
    work.settlingRunId !== undefined &&
    sessionAttachmentTransitionLoans.get(sessionId)?.has(work.settlingRunId) === true
  ) {
    return 'settling-run'
  }
  return undefined
}

/** Admits the teardowns already queued behind the lender that its loan covers. */
function admitWaitersUnderLoan(
  sessionId: string,
  loan: SessionAttachmentTransitionLoan,
  isCovered: (waiter: SessionAttachmentTransitionWaiter) => boolean,
) {
  const state = sessionAttachmentTransitions.get(sessionId)
  if (!state) return
  for (const waiter of state.waiters.filter(isCovered)) {
    if (!removeSessionAttachmentTransitionWaiter(state, waiter)) continue
    waiter.resume(Effect.succeed(borrowedGrant(loan)))
  }
}

export function openSessionAttachmentTransitionLoan(sessionId: string, runId: string) {
  const loans = sessionAttachmentTransitionLoans.get(sessionId) ?? new Map<string, number>()
  loans.set(runId, (loans.get(runId) ?? 0) + 1)
  sessionAttachmentTransitionLoans.set(sessionId, loans)
  admitWaitersUnderLoan(sessionId, 'settling-run', (waiter) => waiter.settlingRunId === runId)
}

export function openSessionRemovalTransitionLoan(sessionId: string) {
  sessionRemovalTransitionLoans.set(
    sessionId,
    (sessionRemovalTransitionLoans.get(sessionId) ?? 0) + 1,
  )
  admitWaitersUnderLoan(sessionId, 'removal', isSettlingWork)
}

export function closeSessionRemovalTransitionLoan(sessionId: string) {
  const count = sessionRemovalTransitionLoans.get(sessionId) ?? 0
  if (count > 1) sessionRemovalTransitionLoans.set(sessionId, count - 1)
  else sessionRemovalTransitionLoans.delete(sessionId)
}

export function closeSessionAttachmentTransitionLoan(sessionId: string, runId: string) {
  const loans = sessionAttachmentTransitionLoans.get(sessionId)
  const count = loans?.get(runId) ?? 0
  if (!loans || count === 0) return
  if (count > 1) loans.set(runId, count - 1)
  else loans.delete(runId)
  if (loans.size === 0) sessionAttachmentTransitionLoans.delete(sessionId)
}

export function acquireSessionAttachmentTransition(
  sessionId: string,
  signal?: AbortSignal,
  work: SettlingWork = {},
) {
  return Effect.callback<SessionAttachmentTransitionGrant, Error>((resume) => {
    if (signal?.aborted) {
      resume(Effect.fail(transitionCancellationError()))
      return
    }
    const loan = sessionAttachmentTransitionLoanFor(sessionId, work)
    if (loan) {
      resume(Effect.succeed(borrowedGrant(loan)))
      return
    }
    const state = sessionAttachmentTransitions.get(sessionId) ?? { locked: false, waiters: [] }
    sessionAttachmentTransitions.set(sessionId, state)
    let waiter: SessionAttachmentTransitionWaiter
    if (signal) {
      const onAbort = () => {
        if (!removeSessionAttachmentTransitionWaiter(state, waiter)) return
        resume(Effect.fail(transitionCancellationError()))
      }
      waiter = { resume, signal, onAbort, ...work }
    } else {
      waiter = { resume, ...work }
    }
    if (!state.locked && state.waiters.length === 0) {
      state.waiters.push(waiter)
      grantNextSessionAttachmentTransition(sessionId, state)
      return
    }
    state.waiters.push(waiter)
    if (signal && waiter.onAbort) {
      signal.addEventListener('abort', waiter.onAbort, { once: true })
      if (signal.aborted) waiter.onAbort()
    }
    return Effect.sync(() => removeSessionAttachmentTransitionWaiter(state, waiter))
  })
}
