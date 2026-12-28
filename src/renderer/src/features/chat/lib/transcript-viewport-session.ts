import {
  type SavedReadingPosition,
  storedReadingPosition,
  storeReadingPosition,
} from './transcript-reading-positions'
import { navigateToRow, TranscriptGlide } from './transcript-navigation'
import type { TranscriptRowIndex } from './transcript-sent-turn'
import { NEAR_BOTTOM_PX, TranscriptViewportController } from './transcript-viewport-controller'
import {
  createDomViewportGeometry,
  disclosureRowKey,
  rowKeysWithin,
  writeTranscriptDiagnosticAttributes,
} from './transcript-viewport-geometry'

/** A disclosure hold ends once the toggled content stops resizing for this long. */
const HOLD_SETTLE_MS = 300
const SAVE_DEBOUNCE_MS = 150
const SCROLLBAR_HIDE_DELAY_MS = 800
/** How long a saved position may wait for hydration to mount its row. */
const RESTORE_GRACE_MS = 1500
const UPWARD_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])
const DOWNWARD_KEYS = new Set(['ArrowDown', 'PageDown', 'End', ' '])
const TOUCH_INTENT_PX = 1

interface TouchPositionEvent {
  readonly touches: ArrayLike<{ readonly clientY: number }>
}

/** Saved reading position for a Session branch, read from storage before mount. */
export const savedReadingPosition = storedReadingPosition

export interface TranscriptViewportView {
  readonly setShowScrollToBottom: (visible: boolean) => void
  readonly setShowScrollbar: (visible: boolean) => void
  /** The row a pending restore is waiting for, so the window can be built around it. */
  readonly setPendingRestoreKey: (key: string | null) => void
  /**
   * Whether the window is bounded like a follower's, during render: the reader follows the live
   * end, or a held sent turn is receiving its reply (which must mount under it, not be capped).
   */
  readonly setBoundsLikeFollower: (boundsLikeFollower: boolean) => void
}

type Timer = ReturnType<typeof setTimeout>

/**
 * One mounted transcript viewport: its elements, controller, timers, and saved reading position.
 *
 * Held for the component's lifetime, so effects and handlers can call it without re-subscribing
 * on every render. The component is keyed by Session and branch, which scopes one instance to one
 * reading position (ADR 0036).
 */
export class TranscriptViewportSession {
  readonly controller: TranscriptViewportController
  readonly savedPosition: SavedReadingPosition
  scroller: HTMLElement | null = null
  content: HTMLElement | null = null
  /** Everything in the content column but the end space: what its ResizeObservers watch. */
  rows: HTMLElement | null = null
  endSpace: HTMLElement | null = null
  /** `navigated`: a row the reader asked for, shown without ending a held sent turn. */
  private pendingRestore: {
    position: SavedReadingPosition
    deadline: number
    navigated?: true
  } | null = null
  private restoreArmed = false
  private readonly glide = new TranscriptGlide()
  private skipNextLayout = false
  private resolveRowKey: (key: string) => string = (key) => key
  /*
   * The position to save, captured while the DOM is live. Reading it at unmount measured a
   * detached scroller as resting at the end and saved every position as "following".
   */
  private lastPosition: SavedReadingPosition = null
  private lastTouchY: number | null = null
  private readonly timers = new Map<'hold' | 'save' | 'scrollbar', Timer>()

  private readonly positionKey: string
  private readonly view: TranscriptViewportView

  constructor(positionKey: string, view: TranscriptViewportView) {
    this.positionKey = positionKey
    this.view = view
    this.savedPosition = savedReadingPosition(positionKey)
    this.lastPosition = this.savedPosition
    this.controller = new TranscriptViewportController(
      createDomViewportGeometry({
        scroller: () => this.scroller,
        content: () => this.content,
        endSpace: () => this.endSpace,
      }),
    )
  }

  attach(part: 'scroller' | 'content' | 'rows' | 'endSpace', element: HTMLElement | null) {
    this[part] = element
  }

  /** DOM handlers for the scroller element. */
  readonly scrollerHandlers = {
    onScroll: () => this.scrolled(),
    onScrollEnd: () => {
      if (this.glide.scrollEnded(this.controller)) this.layout()
    },
    onWheel: (event: { readonly deltaY: number }) => this.wheel(event.deltaY),
    onTouchStart: (event: TouchPositionEvent) => this.touchStarted(event.touches[0]?.clientY),
    onTouchMove: (event: TouchPositionEvent) => this.touchMoved(event.touches[0]?.clientY),
    onTouchEnd: () => this.touchStarted(undefined),
    onPointerDown: (event: { readonly target: EventTarget; readonly currentTarget: EventTarget }) =>
      this.pointerDown(event.target, event.currentTarget),
    onKeyDown: (event: { readonly key: string }) => this.keyDown(event.key),
    onFocus: () => this.controller.readerFocused(),
    onClickCapture: (event: { readonly target: EventTarget }) => this.clickCaptured(event.target),
  }

  /** Keys of the rows currently intersecting the viewport. */
  visibleRowKeys() {
    if (!this.scroller || !this.content) return new Set<string>()
    const { top, bottom } = this.scroller.getBoundingClientRect()
    return rowKeysWithin(this.content, top, bottom)
  }

  /** Arms the saved-position restore once rows exist; hydration may still be arriving. */
  armRestore() {
    if (this.restoreArmed) return
    this.restoreArmed = true
    this.pendingRestore = { position: this.savedPosition, deadline: Date.now() + RESTORE_GRACE_MS }
    this.view.setPendingRestoreKey(this.savedPosition?.key ?? null)
  }

  /**
   * Skips re-applying the mode for the current commit, which is about to be replaced before paint.
   *
   * A turn the reader is inside settles folded for one unpainted commit before it is re-expanded;
   * applying that commit would hand the anchor to whichever row the fold left under the viewport.
   */
  skipLayoutForThisCommit() {
    this.skipNextLayout = true
  }

  /** Tells the controller whether newer rows exist beyond the mounted window. */
  setWindowHasLater(hasLater: boolean) {
    this.controller.setWindowHasLater(hasLater)
  }

  /** Re-applies the viewport mode. Called before paint after every commit and resize. */
  layout() {
    if (this.skipNextLayout) {
      this.skipNextLayout = false
      return
    }
    this.tryRestore()
    if (!this.glide.track(this.controller)) this.controller.applyLayout()
    this.capturePosition()
    this.syncButton()
  }

  private capturePosition() {
    // Until a pending restore lands, the saved position is still the reader's position.
    if (this.pendingRestore !== null || !this.scroller?.isConnected) return
    this.lastPosition = this.controller.readingPosition()
  }

  resized() {
    this.layout()
    if (this.timers.has('hold')) this.scheduleHoldRelease()
  }

  scrolled() {
    if (!this.glide.track(this.controller)) this.controller.handleScroll()
    this.capturePosition()
    this.syncButton()
    this.schedule('save', SAVE_DEBOUNCE_MS, () => this.persist())
    this.view.setShowScrollbar(true)
    this.schedule('scrollbar', SCROLLBAR_HIDE_DELAY_MS, () => this.view.setShowScrollbar(false))
  }

  wheel(deltaY: number) {
    if (deltaY < 0) this.leaveLiveEnd()
    if (deltaY > 0) this.interrupt()
  }

  touchStarted(clientY: number | undefined) {
    this.lastTouchY = clientY ?? null
  }

  /**
   * A finger moving down scrolls the transcript up: leave the live end before the next layout,
   * or a stream's next token could snap the view back between the touch and its scroll event.
   */
  touchMoved(clientY: number | undefined) {
    this.interrupt()
    if (clientY === undefined) return
    const previous = this.lastTouchY
    this.lastTouchY = clientY
    if (previous !== null && clientY > previous + TOUCH_INTENT_PX) this.leaveLiveEnd()
  }

  pointerDown(target: EventTarget, currentTarget: EventTarget) {
    // A press on the scroller itself, rather than its content, is a scrollbar drag.
    if (target === currentTarget) this.leaveLiveEnd()
  }

  keyDown(key: string) {
    if (UPWARD_KEYS.has(key)) this.leaveLiveEnd()
    if (DOWNWARD_KEYS.has(key)) this.interrupt()
  }

  /** Holds the toggled row still while a disclosure changes height (ADR 0036). */
  clickCaptured(target: EventTarget) {
    const key = disclosureRowKey(target)
    if (!key) return
    this.interrupt()
    this.controller.hold(key)
    this.scheduleHoldRelease()
  }

  scrollToBottom() {
    this.interrupt()
    this.controller.follow()
    this.syncButton()
  }

  /** Resolves a persisted row key (`message:<nodeId>`) to the loaded row's live key. */
  resolveKey(key: string) {
    return this.resolveRowKey(key)
  }

  /** Takes the reader to a row, mounted or not yet (the prompt rail, ADR 0075). */
  navigateTo(key: string, smooth: boolean) {
    const targetKey = this.resolveRowKey(key)
    this.interrupt()
    this.pendingRestore = navigateToRow(
      this.controller,
      this.scroller,
      targetKey,
      smooth,
      this.glide,
    )
    // An unmounted row is shown once the window built around it mounts it.
    if (this.pendingRestore) this.view.setPendingRestoreKey(targetKey)
    this.syncButton()
  }

  anchorNewTurn(key: string, precedingKey: string | null) {
    this.interrupt()
    this.controller.anchorNewTurn(key, precedingKey)
    this.syncButton()
  }

  syncRows(index: TranscriptRowIndex, resolveRowKey?: (key: string) => string) {
    if (resolveRowKey) this.resolveRowKey = resolveRowKey
    this.controller.syncRows(index)
  }

  dispose() {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.persist()
  }

  private leaveLiveEnd() {
    this.interrupt()
    this.controller.leaveLiveEnd()
    this.syncButton()
  }

  /** Any reader action supersedes a restore still waiting for its row, and a glide. */
  private interrupt() {
    this.settleRestore()
    this.glide.end()
  }

  private settleRestore() {
    if (this.pendingRestore === null) return
    this.pendingRestore = null
    this.view.setPendingRestoreKey(null)
  }

  private tryRestore() {
    const pending = this.pendingRestore
    if (!pending) return
    if (pending.position === null || Date.now() > pending.deadline) {
      this.settleRestore()
      return
    }
    const resolvedKey = this.resolveRowKey(pending.position.key)
    if (this.controller.hasMountedRow(resolvedKey)) {
      this.settleRestore()
      if (pending.navigated) this.glide.land(this.controller, resolvedKey)
      else this.controller.restore({ ...pending.position, key: resolvedKey })
    }
  }

  private syncButton() {
    this.view.setBoundsLikeFollower(
      this.controller.isFollowing || this.controller.isHoldingSentTurn,
    )
    const mode = this.controller.mode
    writeTranscriptDiagnosticAttributes(
      this.scroller,
      mode.kind === 'following' ? mode.kind : `${mode.kind}:${mode.key}`,
      this.controller.sentTurnKey,
    )
    this.view.setShowScrollToBottom(
      !this.controller.isFollowing && this.controller.distanceToBottom() > NEAR_BOTTOM_PX,
    )
  }

  private schedule(name: 'hold' | 'save' | 'scrollbar', delayMs: number, run: () => void) {
    const existing = this.timers.get(name)
    if (existing) clearTimeout(existing)
    this.timers.set(
      name,
      setTimeout(() => {
        this.timers.delete(name)
        run()
      }, delayMs),
    )
  }

  private scheduleHoldRelease() {
    this.schedule('hold', HOLD_SETTLE_MS, () => {
      this.controller.releaseHold()
      this.syncButton()
    })
  }

  private persist() {
    storeReadingPosition(this.positionKey, this.lastPosition)
  }
}
