/** What an observer's callback reads of each entry here: its box. */
type Delivery = (entries: readonly { readonly contentRect: DOMRectReadOnly }[]) => void

/** Every observed element's delivery, so a test can report a new height to all of them. */
const deliveries: ((height: number) => void)[] = []

/**
 * A ResizeObserver that delivers as a browser does: once in the frame after `observe()`, with the
 * size the element has then (`initialHeight`), and again on each `resizeObservedTo`. The test
 * setup's observer never delivers. Install it with `vi.stubGlobal('ResizeObserver', …)`.
 */
export function deliveringResizeObserver(initialHeight: number) {
  return class DeliveringResizeObserver {
    readonly callback: Delivery

    constructor(callback: Delivery) {
      this.callback = callback
    }

    observe() {
      const deliver = (height: number) => {
        this.callback([{ contentRect: new DOMRect(0, 0, 0, height) }])
      }
      deliveries.push(deliver)
      requestAnimationFrame(() => deliver(initialHeight))
    }

    unobserve() {}

    disconnect() {}
  }
}

/** Reports `height` to every element a `deliveringResizeObserver` observes. */
export function resizeObservedTo(height: number) {
  for (const deliver of deliveries) deliver(height)
}

/** Forgets every observer, for `afterEach`. */
export function forgetResizeObservers() {
  deliveries.length = 0
}
