import {
  hasRailGutter,
  markerIndexAt,
  markerMiddle,
  measureMarkerHeight,
  type PromptRange,
  revealMarkers,
  visiblePromptRange,
} from './prompt-rail-geometry'
import {
  flashPromptBubble,
  markActive,
  markerForKey,
  prefersReducedMotion,
  promptRailPreviewId,
  relight,
  wheelPixels,
} from './prompt-rail-marks'
import type {
  KeyInput,
  PointerInput,
  PromptRailHost,
  PromptRailTranscript,
  PromptRailView,
  WheelInput,
} from './prompt-rail-input'

const SCRUBBING_ATTRIBUTE = 'data-scrubbing'
const PRIMARY_BUTTON = 0
const PRIMARY_BUTTON_PRESSED = 1

/**
 * One transcript's prompt rail (ADR 0075): which markers are lit, which one is pointed at, and
 * where a press or a scrub takes the reader.
 *
 * It writes marker state straight to the DOM. A scroll re-lights markers on most frames and a
 * pointer crossing the rail changes the active one on every marker; rendering either through React
 * would re-render one button per prompt each time. React holds only whether the rail is shown and
 * which marker has the preview.
 */
export class PromptRail {
  private list: HTMLElement | null = null
  /** The list whose markers carry the state below. */
  private marked: HTMLElement | null = null
  private keys: readonly string[] = []
  /** Which marker each prompt's row key has. */
  indexByKey: ReadonlyMap<string, number> = new Map()
  private frame = 0
  private shown = false
  private lit: PromptRange | null = null
  private tabStop: number | null = null
  /** 0 until measured, and again whenever the markers or their size may have changed. */
  private markerHeight = 0
  private activeIndex: number | null = null
  private hovered = false
  private scrub: { readonly pointerId: number; moved: boolean } | null = null
  private pendingFlash: { readonly key: string; readonly deadline: number } | null = null

  private readonly transcript: PromptRailTranscript
  private readonly view: PromptRailView
  readonly host: PromptRailHost

  constructor(transcript: PromptRailTranscript, view: PromptRailView, host: PromptRailHost) {
    this.transcript = transcript
    this.view = view
    this.host = host
  }

  /** DOM handlers for the list of markers. */
  readonly handlers = {
    onPointerDown: (event: PointerInput) => this.pointerDown(event),
    onPointerMove: (event: PointerInput) => this.pointerMove(event),
    onPointerUp: (event: PointerInput) => this.pointerUp(event),
    onPointerCancel: () => this.endScrub(),
    onLostPointerCapture: () => this.endScrub(),
    onPointerLeave: () => this.pointerLeave(),
    // A press must not take focus from the composer; the keyboard still reaches the markers.
    onMouseDown: (event: { preventDefault(): void }) => event.preventDefault(),
    onFocus: (event: { readonly target: EventTarget }) => this.focused(event.target),
    onBlur: (event: { readonly relatedTarget: EventTarget | null }) =>
      this.blurred(event.relatedTarget),
    onKeyDown: (event: KeyInput) => this.keyDown(event),
    onClick: (event: { readonly detail: number; readonly target: EventTarget }) =>
      this.clicked(event.detail, event.target),
    onWheel: (event: WheelInput) => this.wheel(event),
  }

  /** The mounted list of markers, one child per prompt; `null` while the rail is hidden. */
  attach(list: HTMLElement | null) {
    // An unmounted list sends no pointerleave and no pointerup.
    this.hovered = false
    this.endScrub()
    this.list = list
    if (!list || list === this.marked) return
    // A new list's markers carry no state yet. The same list again (React re-ran the ref) does.
    this.marked = list
    this.lit = null
    this.tabStop = null
    this.activeIndex = null
    this.markerHeight = 0
    this.refresh()
  }

  /** The prompts' row keys, in marker order. Called after the markers for them are mounted. */
  setItems(keys: readonly string[]) {
    this.keys = keys
    this.indexByKey = new Map(keys.map((key, index) => [key, index]))
    // Markers are positional: a prompt loaded above moves every index.
    if (this.list) relight(this.list, this.lit, null)
    this.lit = null
    this.activate(null)
    this.refresh()
  }

  /** Follows the transcript's scroll and size until the returned function is called. */
  connect() {
    const { scroller, rows } = this.transcript
    if (!scroller || !rows) return undefined
    scroller.addEventListener('scroll', this.schedule, { passive: true })
    const observer = new ResizeObserver(() => {
      // A zoom resizes the markers with everything else.
      this.markerHeight = 0
      this.schedule()
    })
    observer.observe(scroller)
    // Not the content column: the viewport resizes its end space while this observer is pending.
    observer.observe(rows)
    this.schedule()
    return () => {
      scroller.removeEventListener('scroll', this.schedule)
      observer.disconnect()
      cancelAnimationFrame(this.frame)
      this.frame = 0
    }
  }

  /** Reads the transcript once: whether the rail fits, and which prompts are in view. */
  refresh() {
    const { scroller, content } = this.transcript
    if (!scroller || !content) return
    this.show(hasRailGutter(scroller, content))
    const list = this.list
    if (!list) return
    const range = visiblePromptRange(scroller, content, this)
    if (range) this.light(list, range)
    // Before anything is in view, Tab still reaches the rail at its newest prompt.
    if (this.tabStop === null) this.moveTabStop(list, list.children.length - 1)
    this.flashPending(content)
  }

  /** At most one read per frame, however many scroll and resize events a frame brings. */
  private readonly schedule = () => {
    if (this.frame !== 0) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.refresh()
    })
  }

  private show(shown: boolean) {
    if (shown === this.shown) return
    this.shown = shown
    this.view.setShown(shown)
    if (!shown) this.view.setActive(null)
  }

  private light(list: HTMLElement, range: PromptRange) {
    const lit = this.lit
    if (lit?.first === range.first && lit.last === range.last) return
    relight(list, lit, range)
    this.lit = range
    const inView = range.first <= range.last
    this.moveTabStop(list, inView ? range.first : list.children.length - 1)
    // Never under a pointer: the marker being pointed at would move away from it.
    if (!this.hovered && this.scrub === null) revealMarkers(list, range, this.height(list))
  }

  private height(list: HTMLElement) {
    if (this.markerHeight === 0) this.markerHeight = measureMarkerHeight(list)
    return this.markerHeight
  }

  /** One tab stop for the whole rail; the arrow keys move between markers. */
  private moveTabStop(list: HTMLElement, index: number) {
    if (index === this.tabStop) return
    if (this.tabStop !== null) list.children[this.tabStop]?.setAttribute('tabindex', '-1')
    list.children[index]?.setAttribute('tabindex', '0')
    this.tabStop = index
  }

  private activate(index: number | null) {
    const list = this.list
    if (!list || index === this.activeIndex) return
    const previous = this.activeIndex === null ? undefined : list.children[this.activeIndex]
    previous?.removeAttribute('aria-describedby')
    const marker = index === null ? undefined : list.children[index]
    const next = marker ? index : null
    markActive(list, this.activeIndex, next)
    this.activeIndex = next
    if (next === null || !marker) {
      this.view.setActive(null)
      return
    }
    marker.setAttribute('aria-describedby', promptRailPreviewId(list.id))
    this.view.setActive({ index: next, top: markerMiddle(list, next, this.height(list)) })
  }

  private navigate(index: number, smooth: boolean) {
    const key = this.keys[index]
    const content = this.transcript.content
    if (key === undefined || !content) return
    const reducedMotion = prefersReducedMotion()
    this.transcript.navigateTo(key, smooth && !reducedMotion)
    const deadline = Date.now() + this.host.arrivalGraceMs
    this.pendingFlash = reducedMotion ? null : { key, deadline }
    this.flashPending(content)
  }

  /** Lights the bubble navigated to, once it is mounted: older history is read first. */
  private flashPending(content: HTMLElement) {
    const pending = this.pendingFlash
    if (!pending) return
    const row = `[${this.host.rowKeyAttribute}="${CSS.escape(this.transcript.resolveKey(pending.key))}"]`
    if (flashPromptBubble(content, row) || Date.now() > pending.deadline) this.pendingFlash = null
  }

  private indexOf(target: EventTarget | null) {
    const list = this.list
    if (!list || !(target instanceof Element)) return -1
    return Array.prototype.indexOf.call(list.children, target)
  }

  private indexAt(clientY: number) {
    return this.list ? markerIndexAt(this.list, clientY, this.height(this.list)) : null
  }

  private pointerDown(event: PointerInput) {
    const list = this.list
    const index = this.indexAt(event.clientY)
    if (!list || index === null || event.button !== PRIMARY_BUTTON) return
    this.scrub = { pointerId: event.pointerId, moved: false }
    // Captured, so a drag that strays sideways off the narrow rail keeps scrubbing.
    list.setPointerCapture(event.pointerId)
    list.setAttribute(SCRUBBING_ATTRIBUTE, '')
    this.activate(index)
  }

  private pointerMove(event: PointerInput) {
    if (!this.list) return
    const index = this.indexAt(event.clientY)
    const scrub = this.scrub
    if (scrub?.pointerId !== event.pointerId) {
      this.hovered = true
      this.activate(index)
      return
    }
    // Released where no pointerup reached the rail.
    if ((event.buttons & PRIMARY_BUTTON_PRESSED) === 0) {
      this.endScrub()
      return
    }
    if (index === null || index === this.activeIndex) return
    scrub.moved = true
    this.activate(index)
    this.navigate(index, false)
  }

  private pointerUp(event: PointerInput) {
    const scrub = this.scrub
    if (scrub?.pointerId !== event.pointerId) return
    const index = this.activeIndex ?? this.indexAt(event.clientY)
    this.endScrub()
    // A scrub already took the reader to each marker it crossed.
    if (!scrub.moved && index !== null) this.navigate(index, true)
  }

  private endScrub() {
    if (this.scrub === null) return
    this.scrub = null
    this.list?.removeAttribute(SCRUBBING_ATTRIBUTE)
  }

  private pointerLeave() {
    this.hovered = false
    if (this.scrub !== null) return
    this.activate(null)
    // Held still under the pointer; now the turns in view may be shown again.
    if (this.list && this.lit) revealMarkers(this.list, this.lit, this.height(this.list))
  }

  private focused(target: EventTarget) {
    const index = this.indexOf(target)
    if (index >= 0) this.activate(index)
  }

  private blurred(next: EventTarget | null) {
    if (this.hovered || this.indexOf(next) >= 0) return
    this.activate(null)
  }

  private keyDown(event: KeyInput) {
    const list = this.list
    const index = this.indexOf(event.target)
    if (!list || index < 0) return
    const next = markerForKey(event.key, index, list.children.length)
    const marker = next === null ? undefined : list.children[next]
    if (!(marker instanceof HTMLElement)) return
    event.preventDefault()
    marker.focus()
  }

  /** A keyboard or assistive press; a pointer press is taken at pointerup, where a scrub ends. */
  private clicked(detail: number, target: EventTarget) {
    const index = this.indexOf(target)
    if (detail === 0 && index >= 0) this.navigate(index, true)
  }

  /** A rail that scrolls keeps the wheel; one that fits hands it to the transcript beside it. */
  private wheel(event: WheelInput) {
    const list = this.list
    const scroller = this.transcript.scroller
    if (!list || !scroller || list.scrollHeight > list.clientHeight) return
    const deltaY = wheelPixels(event, scroller.clientHeight)
    this.transcript.wheel(deltaY)
    scroller.scrollTop += deltaY
  }
}
