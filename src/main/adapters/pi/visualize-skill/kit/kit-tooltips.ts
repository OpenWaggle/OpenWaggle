import {
  autoUpdate,
  computePosition,
  flip,
  offset,
  type Placement,
  shift,
  size,
} from '@floating-ui/dom'

const TOOLTIP_PLACEMENTS: ReadonlySet<string> = new Set(['top', 'right', 'bottom', 'left'])
const TOOLTIP_GAP_PX = 5
const HOVER_DELAY_MS = 700
const SKIP_DELAY_MS = 300
const RANDOM_ID_RADIX = 36

function isPlacement(value: string | null): value is Placement {
  return value !== null && TOOLTIP_PLACEMENTS.has(value)
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && 'nodeType' in value
}

function isElement(value: unknown): value is Element {
  return isNode(value) && value.nodeType === Node.ELEMENT_NODE
}

function triggerOf(target: EventTarget | null) {
  return isElement(target) ? target.closest('[data-tooltip]') : null
}

function containsTarget(trigger: Element, target: EventTarget | null) {
  return isNode(target) && trigger.contains(target)
}

function contentOf(trigger: Element) {
  return trigger.getAttribute('data-tooltip')?.trim() ?? ''
}

function placementOf(trigger: Element) {
  const placement = trigger.getAttribute('data-tooltip-placement')
  return isPlacement(placement) ? placement : 'top'
}

function randomIdSuffix() {
  return 'randomUUID' in crypto ? crypto.randomUUID() : Date.now().toString(RANDOM_ID_RADIX)
}

/**
 * The standalone visualization's `[data-tooltip]` labels: one `.tooltip` positioned with Floating
 * UI, opened after a hover delay (none while another is open or just closed), at once on keyboard
 * focus, and pinned by a touch until the next one.
 */
export class KitTooltips {
  readonly #tooltipId = `codex-visualization-tooltip-${randomIdSuffix()}`
  #activeTrigger: Element | null = null
  #pendingTrigger: Element | null = null
  #tooltip: HTMLDivElement | null = null
  #openTimeout: number | null = null
  #autoUpdateCleanup: (() => void) | null = null
  #positionRequest = 0
  #skipDelayUntil = 0
  #lastPointerWasTouch = false
  #pinnedByTouch = false

  readonly #handlePointerOpen = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return
    const trigger = triggerOf(event.target)
    if (trigger === null || containsTarget(trigger, event.relatedTarget)) return
    this.#requestOpen(trigger)
  }

  readonly #handlePointer = (event: PointerEvent) => {
    this.#lastPointerWasTouch = event.type === 'pointerdown' && event.pointerType === 'touch'
  }

  readonly #handleTouchClick = (event: MouseEvent) => {
    const isTouch =
      ('pointerType' in event && event.pointerType === 'touch') || this.#lastPointerWasTouch
    this.#lastPointerWasTouch = false
    if (!isTouch || event.detail === 0) return
    const trigger = triggerOf(event.target)
    if (
      trigger === null ||
      !trigger.isConnected ||
      contentOf(trigger).length === 0 ||
      (this.#pinnedByTouch && this.#activeTrigger === trigger)
    ) {
      if (this.#pinnedByTouch) this.#close()
      return
    }
    this.#open(trigger)
    this.#pinnedByTouch = this.#activeTrigger === trigger
    window.setTimeout(() => {
      if (this.#activeTrigger === trigger && !trigger.isConnected) this.#close(false)
    }, 0)
  }

  readonly #handleLeave = (event: PointerEvent | FocusEvent) => {
    if (this.#pinnedByTouch) return
    const trigger = triggerOf(event.target)
    if (trigger === null || containsTarget(trigger, event.relatedTarget)) return
    if (this.#activeTrigger === trigger || this.#pendingTrigger === trigger) this.#close()
  }

  readonly #handleFocusIn = (event: FocusEvent) => {
    const trigger = triggerOf(event.target)
    if (trigger?.matches(':focus-visible')) this.#requestOpen(trigger, true)
  }

  readonly #handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') this.#close()
  }

  readonly #handleContextMenu = (event: MouseEvent) => {
    this.#lastPointerWasTouch = false
    const trigger = triggerOf(event.target)
    if (this.#activeTrigger === trigger || this.#pendingTrigger === trigger) this.#close()
  }

  #close(activateSkipDelay = true) {
    this.#clearOpenTimeout()
    this.#pinnedByTouch = false
    this.#positionRequest += 1
    this.#autoUpdateCleanup?.()
    this.#autoUpdateCleanup = null
    if (this.#activeTrigger === null) return
    this.#setDescribedBy(this.#activeTrigger, false)
    this.#activeTrigger = null
    this.#tooltip?.remove()
    if (activateSkipDelay) this.#skipDelayUntil = Date.now() + SKIP_DELAY_MS
  }

  /** Listens on the document until the page goes away, then closes and forgets the tooltip. */
  install() {
    document.addEventListener('pointerover', this.#handlePointerOpen)
    document.addEventListener('pointerdown', this.#handlePointer)
    document.addEventListener('pointercancel', this.#handlePointer)
    document.addEventListener('click', this.#handleTouchClick)
    document.addEventListener('pointerout', this.#handleLeave)
    document.addEventListener('focusin', this.#handleFocusIn)
    document.addEventListener('focusout', this.#handleLeave)
    document.addEventListener('keydown', this.#handleKeyDown)
    document.addEventListener('contextmenu', this.#handleContextMenu)
    window.addEventListener('pagehide', () => this.#destroy(), { once: true })
  }

  #destroy() {
    this.#close(false)
    this.#lastPointerWasTouch = false
    document.removeEventListener('pointerover', this.#handlePointerOpen)
    document.removeEventListener('pointerdown', this.#handlePointer)
    document.removeEventListener('pointercancel', this.#handlePointer)
    document.removeEventListener('click', this.#handleTouchClick)
    document.removeEventListener('pointerout', this.#handleLeave)
    document.removeEventListener('focusin', this.#handleFocusIn)
    document.removeEventListener('focusout', this.#handleLeave)
    document.removeEventListener('keydown', this.#handleKeyDown)
    document.removeEventListener('contextmenu', this.#handleContextMenu)
    this.#tooltip = null
  }

  #floatingTooltip() {
    if (this.#tooltip === null) {
      const tooltip = document.createElement('div')
      tooltip.id = this.#tooltipId
      tooltip.className = 'tooltip'
      tooltip.setAttribute('role', 'tooltip')
      this.#tooltip = tooltip
    }
    return this.#tooltip
  }

  #setDescribedBy(trigger: Element, described: boolean) {
    const ids = new Set(
      (trigger.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean),
    )
    if (described) ids.add(this.#tooltipId)
    else ids.delete(this.#tooltipId)
    if (ids.size === 0) trigger.removeAttribute('aria-describedby')
    else trigger.setAttribute('aria-describedby', [...ids].join(' '))
  }

  #clearOpenTimeout() {
    if (this.#openTimeout !== null) {
      window.clearTimeout(this.#openTimeout)
      this.#openTimeout = null
    }
    this.#pendingTrigger = null
  }

  #updatePosition(trigger: Element, floating: HTMLElement) {
    this.#positionRequest += 1
    const request = this.#positionRequest
    void computePosition(trigger, floating, {
      middleware: [
        offset(TOOLTIP_GAP_PX),
        flip({ padding: TOOLTIP_GAP_PX }),
        shift({ padding: TOOLTIP_GAP_PX }),
        size({
          padding: TOOLTIP_GAP_PX,
          apply({ availableHeight, availableWidth, elements }) {
            const { style } = elements.floating
            style.setProperty('--tooltip-available-width', `${Math.max(0, availableWidth)}px`)
            style.setProperty('--tooltip-available-height', `${Math.max(0, availableHeight)}px`)
          },
        }),
      ],
      placement: placementOf(trigger),
      strategy: 'fixed',
    })
      .then(({ x, y }) => {
        if (this.#activeTrigger !== trigger || request !== this.#positionRequest) return
        const scale = window.devicePixelRatio || 1
        const left = Math.round(x * scale) / scale
        const top = Math.round(y * scale) / scale
        floating.style.transform = `translate(${left}px, ${top}px)`
        floating.style.visibility = 'visible'
      })
      .catch(() => {
        if (this.#activeTrigger === trigger && request === this.#positionRequest) this.#close(false)
      })
  }

  #open(trigger: Element) {
    const content = contentOf(trigger)
    if (!trigger.isConnected || content.length === 0) return
    this.#clearOpenTimeout()
    if (this.#activeTrigger === trigger) return
    this.#close()
    const floating = this.#floatingTooltip()
    floating.textContent = content
    floating.style.visibility = 'hidden'
    floating.style.transform = 'translate(0, 0)'
    document.body.appendChild(floating)
    this.#activeTrigger = trigger
    this.#setDescribedBy(trigger, true)
    this.#autoUpdateCleanup = autoUpdate(trigger, floating, () => {
      this.#updatePosition(trigger, floating)
    })
  }

  #requestOpen(trigger: Element, immediate = false) {
    if (
      contentOf(trigger).length === 0 ||
      this.#activeTrigger === trigger ||
      this.#pendingTrigger === trigger
    ) {
      return
    }
    this.#clearOpenTimeout()
    this.#pendingTrigger = trigger
    const waitForHover =
      !immediate && this.#activeTrigger === null && Date.now() >= this.#skipDelayUntil
    if (!waitForHover) {
      this.#open(trigger)
      return
    }
    this.#openTimeout = window.setTimeout(() => {
      this.#openTimeout = null
      this.#pendingTrigger = null
      this.#open(trigger)
    }, HOVER_DELAY_MS)
  }
}
