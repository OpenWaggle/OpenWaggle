import { type TooltipContent, tooltipContent } from './tooltip-content'

/** Short enough to read as instant, long enough that a pointer crossing the window opens nothing. */
export const TOOLTIP_OPEN_DELAY_MS = 50
/** After one tooltip closes, the next one within this time opens with no delay. */
export const TOOLTIP_NEXT_WITHIN_MS = 300

const WATCHED_ATTRIBUTES = ['title', 'aria-description']
const MODIFIER_KEYS = new Set(['Alt', 'Control', 'Meta', 'Shift'])
/**
 * Tab alone opens a tooltip on focus. Focus that code moves, as a dialog opens, does not, and nor
 * do arrow keys: in a menu or a list, each row's tooltip would lie over the rows still to come.
 */
const FOCUS_KEY = 'Tab'
/** An open menu's trigger says what it is by the menu, which its tooltip would cover. */
const OPEN_MENU_TRIGGER = '[aria-haspopup][aria-expanded="true"]'

export interface TooltipView {
  readonly anchor: Element
  readonly content: TooltipContent
  readonly pointer: { readonly x: number; readonly y: number } | null
}

/** The element under the pointer that has a tooltip, with the `title` taken off it. */
interface Hovered {
  readonly element: Element
  title: string | null
  readonly pointer: { readonly x: number; readonly y: number }
}

function parentAcrossShadow(element: Element) {
  if (element.parentElement !== null) return element.parentElement
  const root = element.getRootNode()
  return root instanceof ShadowRoot ? root.host : null
}

/**
 * Shows every `title` in the window as the app's own tooltip.
 *
 * The browser's tooltip opens after the operating system's delay (about a second on macOS) and
 * cannot be styled. Reading `title` here, by delegation, replaces it for every element at once:
 * a component writes a plain `title`, and `aria-description` for a second line that explains.
 *
 * While the pointer is on an element its `title` is empty, which is what stops the browser from
 * showing its own (an empty title also stops its search through the ancestors). It is put back when
 * the pointer leaves. React compares props with props, not with the DOM, so it does not notice; a
 * title React changes meanwhile is picked up by the observer.
 */
export class TooltipController {
  readonly #render: (view: TooltipView | null) => void
  readonly #observer = new MutationObserver(() => this.#takeChangedTitle())
  /** Reports an element that was removed or hidden, which sends no pointer or focus event. */
  readonly #anchorObserver = new ResizeObserver(() => this.#closeIfGone())
  #hovered: Hovered | null = null
  #view: TooltipView | null = null
  #timer: number | null = null
  #closedAt = Number.NEGATIVE_INFINITY
  #movingFocus = false

  constructor(render: (view: TooltipView | null) => void) {
    this.#render = render
  }

  connect() {
    const listeners = new AbortController()
    const { signal } = listeners
    const options = { capture: true, passive: true, signal }
    window.addEventListener('pointerover', (event) => this.#pointerOver(event), options)
    window.addEventListener('pointerdown', () => this.#dismiss(), options)
    window.addEventListener('keydown', (event) => this.#keyDown(event), options)
    window.addEventListener('keyup', () => this.#forgetTab(), options)
    window.addEventListener('focusin', (event) => this.#focusIn(event), options)
    window.addEventListener('focusout', () => this.#focusOut(), options)
    window.addEventListener('scroll', (event) => this.#scrolled(event), options)
    window.addEventListener('blur', () => this.#dismiss(), { signal })
    window.addEventListener('resize', () => this.#dismiss(), { signal })
    document.documentElement.addEventListener('pointerleave', () => this.#leave(), { signal })
    return () => {
      listeners.abort()
      this.#leave()
    }
  }

  #pointerOver(event: PointerEvent) {
    // A touch has no hover: the press it starts would flash the tooltip under the finger.
    if (event.pointerType === 'touch') return
    const path = event.composedPath().filter((node) => node instanceof Element)
    // A frame's title is its accessible name, and what is under the pointer is the frame's own page.
    const inFrame = path[0] instanceof HTMLIFrameElement
    const element = inFrame ? null : (path.find((node) => this.#describes(node)) ?? null)
    if (element === (this.#hovered?.element ?? null)) return
    this.#leave()
    // `title=""` says there is no tooltip here, whatever the elements around it say.
    if (element === null || element.getAttribute('title') === '') return
    this.#hovered = {
      element,
      title: element.getAttribute('title'),
      pointer: { x: event.clientX, y: event.clientY },
    }
    element.setAttribute('title', '')
    this.#observer.observe(element, { attributeFilter: WATCHED_ATTRIBUTES })
    if (performance.now() - this.#closedAt < TOOLTIP_NEXT_WITHIN_MS) {
      this.#showHovered()
      return
    }
    this.#timer = window.setTimeout(() => this.#showHovered(), TOOLTIP_OPEN_DELAY_MS)
  }

  /**
   * Whether the element has a tooltip of its own, or an empty title that says it has none. An
   * `aria-description` inside a `title=""` (a hover card's trigger) is for a screen reader only.
   */
  #describes(element: Element) {
    if (element.hasAttribute('title')) return true
    if (!element.hasAttribute('aria-description')) return false
    const silenced = element.closest('[title=""]')
    return silenced === null || silenced === this.#hovered?.element
  }

  #titleOf(element: Element) {
    return this.#hovered?.element === element ? this.#hovered.title : element.getAttribute('title')
  }

  /** The innermost element with something to say, from the hovered one outwards. */
  #showHovered() {
    const hovered = this.#hovered
    let anchor = hovered?.element ?? null
    while (hovered !== null && anchor !== null) {
      const title = this.#titleOf(anchor)
      if (title === '' || anchor.matches(OPEN_MENU_TRIGGER)) return
      const content = tooltipContent(anchor, title)
      if (content !== null) {
        this.#show({ anchor, content, pointer: hovered.pointer })
        return
      }
      anchor = parentAcrossShadow(anchor)
    }
  }

  #show(view: TooltipView | null) {
    if (view === null && this.#view !== null) this.#closedAt = performance.now()
    if (view?.anchor !== this.#view?.anchor) {
      this.#anchorObserver.disconnect()
      if (view !== null) this.#anchorObserver.observe(view.anchor)
    }
    this.#view = view
    this.#render(view)
  }

  #closeIfGone() {
    if (this.#view?.anchor.getClientRects().length === 0) this.#show(null)
  }

  #cancelOpening() {
    if (this.#timer !== null) window.clearTimeout(this.#timer)
    this.#timer = null
  }

  /** Closes the tooltip; the element under the pointer shows it again only after the pointer left. */
  #dismiss() {
    this.#movingFocus = false
    this.#cancelOpening()
    if (this.#view !== null) this.#show(null)
  }

  #leave() {
    this.#cancelOpening()
    if (this.#view !== null) this.#show(null)
    const hovered = this.#hovered
    if (hovered === null) return
    this.#hovered = null
    // Records of a title React wrote just now, which must win over the one taken before it.
    const changed = this.#observer.takeRecords().length > 0
    this.#observer.disconnect()
    if (changed && hovered.element.getAttribute('title') !== '') return
    if (hovered.title === null) hovered.element.removeAttribute('title')
    else hovered.element.setAttribute('title', hovered.title)
  }

  #takeChangedTitle() {
    const hovered = this.#hovered
    if (hovered === null) return
    const title = hovered.element.getAttribute('title')
    if (title !== '') {
      hovered.title = title
      hovered.element.setAttribute('title', '')
    }
    if (this.#view?.anchor !== hovered.element) return
    const content = tooltipContent(hovered.element, hovered.title)
    this.#show(content === null ? null : { ...this.#view, content })
  }

  #keyDown(event: KeyboardEvent) {
    if (MODIFIER_KEYS.has(event.key)) return
    this.#dismiss()
    this.#movingFocus = event.key === FOCUS_KEY
  }

  #forgetTab() {
    this.#movingFocus = false
  }

  #focusIn(event: FocusEvent) {
    const [element] = event.composedPath()
    const byTab = this.#movingFocus
    // One Tab moves focus once: focus that code moves after it opens nothing.
    this.#movingFocus = false
    if (!byTab || !(element instanceof Element) || !this.#describes(element)) return
    const title = this.#titleOf(element)
    if (title === '' || element.matches(OPEN_MENU_TRIGGER)) return
    const content = tooltipContent(element, title)
    if (content !== null) this.#show({ anchor: element, content, pointer: null })
  }

  #focusOut() {
    if (this.#view?.pointer === null) this.#show(null)
  }

  #scrolled(event: Event) {
    const view = this.#view
    if (view === null || !(event.target instanceof Node) || !event.target.contains(view.anchor)) {
      return
    }
    // Focus scrolls its element into view: the tooltip follows it. A pointer's element moved away.
    if (view.pointer === null) this.#show({ ...view })
    else this.#dismiss()
  }
}
