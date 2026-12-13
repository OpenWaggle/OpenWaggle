import { FOLLOW_UP_EDIT_HOLD_RENEW_INTERVAL_MS } from '../domain/session-control/follow-up-edit-lease'

/** One Follow-up edit hold a desktop window began. */
export interface WindowFollowUpEditHold {
  readonly sessionId: string
  readonly followUpId: string
  readonly holdId: string
}

export interface FollowUpEditHoldWindowLeaseDependencies {
  /** Renews a hold with the Host; resolves `false` when the Host no longer has it. */
  readonly renew: (hold: WindowFollowUpEditHold) => Promise<boolean>
  /** Releases a hold with the Host (a Follow-up edit cancel). */
  readonly release: (hold: WindowFollowUpEditHold) => Promise<void>
  /** Calls `onGone` once when the window closes, reloads, navigates away, or crashes. */
  readonly watchWindow: (windowId: number, onGone: () => void) => void
  readonly onError?: (message: string, error: unknown) => void
  /** Repeats `callback` every `ms` until the returned function is called. */
  readonly repeat?: (callback: () => void, ms: number) => () => void
  /** The time in epoch ms; a parked hold ends `PARKED_HOLD_DEADLINE_MS` after it was parked. */
  readonly now?: () => number
  /**
   * The app is quitting and can no longer ask the Host: windows close after its runtime is gone.
   * Their holds are not released then; the Host lets the leases expire.
   */
  readonly quitting?: () => boolean
}

/**
 * How long a hold stays parked with no window renewing it: a backstop for a hold whose drafts
 * nothing takes (a main window that stays closed), so its queue does not wait behind it for good.
 */
export const PARKED_HOLD_DEADLINE_MS = 10 * 60 * 1000

interface ParkedHold {
  readonly hold: WindowFollowUpEditHold
  readonly parkedAt: number
}

function repeatWithTimer(callback: () => void, ms: number) {
  const timer = setInterval(callback, ms)
  timer.unref()
  return () => clearInterval(timer)
}

/**
 * Binds Follow-up edit holds to the desktop window that began them (ADR 0044). The Host owns each
 * hold as a lease that expires unless renewed; this keeps renewing the holds of live windows and
 * releases a window's holds as soon as that window closes or reloads. When the desktop app or its
 * Host connection goes away, renewal stops and the Host lets the leases expire.
 */
export class FollowUpEditHoldWindowLeases {
  private readonly holdsByWindow = new Map<number, Map<string, WindowFollowUpEditHold>>()
  /** Holds no window renews: parked until a window adopts them, by hold id. */
  private readonly parked = new Map<string, ParkedHold>()
  private readonly watchedWindows = new Set<number>()
  private stopRenewal: (() => void) | undefined
  private renewing = false

  private readonly dependencies: FollowUpEditHoldWindowLeaseDependencies

  constructor(dependencies: FollowUpEditHoldWindowLeaseDependencies) {
    this.dependencies = dependencies
  }

  /** Starts tracking a hold the window began. Tracking the same hold again is a no-op. */
  track(windowId: number, hold: WindowFollowUpEditHold) {
    this.forget(hold.holdId)
    const holds = this.holdsByWindow.get(windowId) ?? new Map<string, WindowFollowUpEditHold>()
    holds.set(hold.holdId, hold)
    this.holdsByWindow.set(windowId, holds)
    if (!this.watchedWindows.has(windowId)) {
      this.watchedWindows.add(windowId)
      this.dependencies.watchWindow(windowId, () => void this.releaseWindow(windowId))
    }
    this.ensureTimer()
  }

  /**
   * Moves a hold this user already holds to the window that adopts it, once the Host confirms the
   * hold is still live: that window now renews it and releases it when it closes. A hold the Host
   * no longer has stops being tracked. `isCurrent` is false when the adopting page changed while
   * the Host was asked, so the hold is not bound to the window's next page.
   */
  async adopt(windowId: number, hold: WindowFollowUpEditHold, isCurrent: () => boolean) {
    if (!(await this.dependencies.renew(hold))) {
      this.forget(hold.holdId)
      return false
    }
    if (!isCurrent()) return false
    this.track(windowId, hold)
    return true
  }

  /**
   * Parks every hold a window renews: they are renewed here, with no window, until a window adopts
   * them (`adopt`), and their window closing no longer releases them. A Session pop-out that closes
   * parks its holds this way before its page is destroyed, so the edit waits for a composer in a
   * main window that may be closed or still loading (`docs/specs/session-pop-out.md`).
   */
  park(windowId: number) {
    const holds = this.heldBy(windowId)
    this.holdsByWindow.delete(windowId)
    const parkedAt = this.now()
    for (const hold of holds) this.parked.set(hold.holdId, { hold, parkedAt })
    if (holds.length > 0) this.ensureTimer()
  }

  /** Takes a Session's parked holds, or only `holdId`, out of the parked set. */
  private unpark(sessionId: string, holdId?: string) {
    const holds = [...this.parked.values()]
      .map((parked) => parked.hold)
      .filter(
        (hold) => hold.sessionId === sessionId && (holdId === undefined || hold.holdId === holdId),
      )
    for (const hold of holds) this.parked.delete(hold.holdId)
    return holds
  }

  /**
   * Releases the parked holds of a Session whose drafts went with it, or that is gone; or only
   * `holdId`, which no draft names any more.
   */
  releaseParked(sessionId: string, holdId?: string) {
    const holds = this.unpark(sessionId, holdId)
    this.stopTimerWhenIdle()
    return this.releaseAll(holds, 'A parked Follow-up edit could not be released')
  }

  /**
   * A main window took a Session's returned drafts: the parked hold its drafts name goes to that
   * window's page, which has loaded by then, so it ends with that page as every other hold does
   * until its composer adopts it. Any other parked hold of the Session is released: no draft names
   * it, so no composer would adopt it, and its queue would wait. `samePage` is false when the
   * window shows another page than the one that read the drafts (a naming handled after a reload):
   * that page has no draft to adopt the hold, so it is released too.
   */
  handOverParked(
    windowId: number,
    sessionId: string,
    adoptHoldId: string | undefined,
    samePage: () => boolean,
  ) {
    const holds = this.unpark(sessionId)
    const adopted = samePage() ? adoptHoldId : undefined
    const named = holds.filter((hold) => hold.holdId === adopted)
    for (const hold of named) this.track(windowId, hold)
    this.stopTimerWhenIdle()
    return this.releaseAll(
      holds.filter((hold) => hold.holdId !== adopted),
      'A parked Follow-up edit no draft names could not be released',
    )
  }

  /** Stops tracking a hold that was saved, cancelled, or lost. */
  forget(holdId: string) {
    this.parked.delete(holdId)
    for (const [windowId, holds] of this.holdsByWindow) {
      if (holds.delete(holdId) && holds.size === 0) this.holdsByWindow.delete(windowId)
    }
    this.stopTimerWhenIdle()
  }

  heldBy(windowId: number) {
    const hold: readonly WindowFollowUpEditHold[] = [
      ...(this.holdsByWindow.get(windowId)?.values() ?? []),
    ]
    return hold
  }

  /** Releases every hold of a window that closed, reloaded, or crashed. */
  releaseWindow(windowId: number) {
    this.watchedWindows.delete(windowId)
    const holds = this.heldBy(windowId)
    this.holdsByWindow.delete(windowId)
    this.stopTimerWhenIdle()
    return this.releaseAll(holds, 'A closed window could not release its Follow-up edit')
  }

  private releaseAll(holds: readonly WindowFollowUpEditHold[], failure: string) {
    if (this.dependencies.quitting?.() === true) return Promise.resolve()
    return Promise.all(
      holds.map((hold) =>
        this.dependencies.release(hold).catch((error: unknown) => {
          // The lease still expires on the Host; this only delays the queue until then.
          this.dependencies.onError?.(failure, error)
        }),
      ),
    ).then(() => undefined)
  }

  /**
   * Renews every tracked hold once. A hold the Host no longer has stops being tracked and is
   * cancelled, which lets its queue deliver at once instead of waiting for the Host's sweep.
   */
  async renewAll() {
    if (this.renewing) return
    this.renewing = true
    try {
      const expired = this.releaseExpiredParked()
      const holds = [
        ...[...this.holdsByWindow.values()].flatMap((byHold) => [...byHold.values()]),
        ...[...this.parked.values()].map((parked) => parked.hold),
      ]
      await Promise.all(
        holds.map(async (hold) => {
          try {
            if (await this.dependencies.renew(hold)) return
            this.forget(hold.holdId)
            await this.dependencies.release(hold)
          } catch (error) {
            // Keep the hold: a transient Host failure must not end an edit early. If the Host
            // stays unreachable, its lease expires there.
            this.dependencies.onError?.('A Follow-up edit hold could not be renewed', error)
          }
        }),
      )
      await expired
    } finally {
      this.renewing = false
    }
  }

  /** Ends the holds parked longer than `PARKED_HOLD_DEADLINE_MS`; their queues deliver. */
  private releaseExpiredParked() {
    const deadline = this.now() - PARKED_HOLD_DEADLINE_MS
    const expired = [...this.parked.values()].filter((parked) => parked.parkedAt <= deadline)
    for (const { hold } of expired) this.parked.delete(hold.holdId)
    this.stopTimerWhenIdle()
    return this.releaseAll(
      expired.map((parked) => parked.hold),
      'A parked Follow-up edit could not be released at its deadline',
    )
  }

  private now() {
    return (this.dependencies.now ?? Date.now)()
  }

  private ensureTimer() {
    if (this.stopRenewal) return
    const repeat = this.dependencies.repeat ?? repeatWithTimer
    this.stopRenewal = repeat(() => {
      void this.renewAll()
    }, FOLLOW_UP_EDIT_HOLD_RENEW_INTERVAL_MS)
  }

  private stopTimerWhenIdle() {
    if (this.holdsByWindow.size === 0 && this.parked.size === 0) this.stopTimer()
  }

  private stopTimer() {
    this.stopRenewal?.()
    this.stopRenewal = undefined
  }
}

/**
 * Counts page loads per window. A Follow-up edit begun by a page that has since reloaded, crashed,
 * or closed must be released, not bound to the window's next page, so the begin snapshots the
 * generation before it is sent and the hold is tracked only if the generation is unchanged.
 */
export class WindowPageGenerations {
  private readonly generations = new Map<number, number>()

  /** Subscribes to the window's page changes; `false` when the window is already gone. */
  private readonly watch: (
    windowId: number,
    events: { readonly pageChanged: () => void; readonly destroyed: () => void },
  ) => boolean

  constructor(
    watch: (
      windowId: number,
      events: { readonly pageChanged: () => void; readonly destroyed: () => void },
    ) => boolean,
  ) {
    this.watch = watch
  }

  snapshot(windowId: number) {
    const current = this.generations.get(windowId)
    if (current !== undefined) return current
    const watching = this.watch(windowId, {
      pageChanged: () => {
        this.generations.set(windowId, (this.generations.get(windowId) ?? 0) + 1)
      },
      destroyed: () => {
        this.generations.delete(windowId)
      },
    })
    if (!watching) return undefined
    this.generations.set(windowId, 0)
    return 0
  }

  isCurrent(windowId: number, generation: number | undefined) {
    return generation !== undefined && this.generations.get(windowId) === generation
  }
}
