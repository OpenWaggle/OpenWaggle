import { vi } from 'vitest'

/**
 * A small layout engine for menus and popovers in jsdom, which lays nothing out
 * (`docs/specs/session-pop-out.md`, "Content at 420px"). A test gives the window its size and each
 * trigger its box, as measured in the app; a panel takes its size from the test and its place from
 * where its classes or style put it next to its trigger, or from the inline place
 * `useKeepPanelInsideWindow` gave it. Size limits the hook sets shrink the box.
 */

export interface FakeBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** The open panels of `Popover`, the model picker, the suggestion lists and an approval's scopes. */
export const PANEL_SELECTOR =
  '[role="menu"], [role="listbox"], dialog, fieldset, [data-model-picker-open], [data-fake-layout-panel]'
const TRIGGER_GAP_PX = 4
/** `left-1/2` and `-translate-x-1/2` place a panel at half its trigger's or its own width. */
const HALF = 0.5
/** The thinking level's menu, six levels, as measured in the app. */
const DEFAULT_PANEL_SIZE = { width: 160, height: 196 }

export function setWindowSize(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
  window.dispatchEvent(new Event('resize'))
}

function rect({ left, top, width, height }: FakeBox) {
  return new DOMRect(left, top, width, height)
}

function pixels(value: string) {
  return value.endsWith('px') ? Number.parseFloat(value) : null
}

function shownSize(panel: HTMLElement, natural: { width: number; height: number }) {
  const maxWidth = pixels(panel.style.maxWidth)
  const maxHeight = pixels(panel.style.maxHeight)
  return {
    width: maxWidth === null ? natural.width : Math.min(natural.width, maxWidth),
    height: maxHeight === null ? natural.height : Math.min(natural.height, maxHeight),
  }
}

/** Where the panel's classes or own style put it: above or below, from the trigger's start or end. */
function placedBox(panel: HTMLElement, anchor: DOMRect, size: { width: number; height: number }) {
  const classes = panel.className
  const above = classes.includes('bottom-full') || panel.style.bottom.startsWith('calc(100%')
  const fromEnd = /\bright-0\b/u.test(classes)
  const fromMiddle = /(^|\s)left-1\/2(\s|$)/u.test(classes)
  const start = fromMiddle ? anchor.left + anchor.width * HALF : anchor.left
  return {
    left: fromEnd ? anchor.right - size.width : start,
    top: above ? anchor.top - TRIGGER_GAP_PX - size.height : anchor.bottom + TRIGGER_GAP_PX,
    ...size,
  }
}

/** A centring shift its classes give (`-translate-x-1/2`), unless its own style turns it off. */
function shifted(panel: HTMLElement, box: FakeBox) {
  const centred = /(^|\s)-translate-x-1\/2(\s|$)/u.test(panel.className)
  if (!centred || panel.style.translate === 'none') return box
  return { ...box, left: box.left - box.width * HALF }
}

export interface FakePanelLayout {
  /** Gives an element, a trigger usually, its box. */
  readonly place: (element: Element, box: FakeBox) => void
  /** The natural size of every panel the matcher accepts; the first match wins. */
  readonly sizePanels: (
    matches: (panel: HTMLElement) => boolean,
    size: { width: number; height: number },
  ) => void
}

/**
 * Installs the layout until `vi.restoreAllMocks()`. A panel's anchor is its parent, which is the
 * `relative` wrapper of `Popover` and the model picker; the wrapper takes its trigger's box. In
 * jsdom no element has an offset parent, so an inline place is in window coordinates.
 */
export function installFakePanelLayout() {
  const boxes = new Map<Element, FakeBox>()
  const sizes: {
    matches: (panel: HTMLElement) => boolean
    size: { width: number; height: number }
  }[] = []
  const naturalSize = (panel: HTMLElement) =>
    sizes.find((entry) => entry.matches(panel))?.size ?? DEFAULT_PANEL_SIZE
  const boxOf = (element: Element): DOMRect => {
    const given = boxes.get(element)
    if (given !== undefined) return rect(given)
    if (element instanceof HTMLElement && element.matches(PANEL_SELECTOR)) {
      const size = shownSize(element, naturalSize(element))
      const left = pixels(element.style.left)
      const top = pixels(element.style.top)
      if (left !== null && top !== null) return rect(shifted(element, { left, top, ...size }))
      // A fixed list hung from a caret by its bottom edge, as the `@` suggestions are.
      const bottom = pixels(element.style.bottom)
      if (left !== null && bottom !== null) {
        return rect(
          shifted(element, { left, top: window.innerHeight - bottom - size.height, ...size }),
        )
      }
      const parent = element.parentElement
      const anchor = parent === null ? new DOMRect() : boxOf(parent)
      return rect(shifted(element, placedBox(element, anchor, size)))
    }
    const trigger = element.firstElementChild
    return trigger !== null && boxes.has(trigger) ? boxOf(trigger) : new DOMRect()
  }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return boxOf(this)
  })
  const layout: FakePanelLayout = {
    place: (element, box) => {
      boxes.set(element, box)
    },
    sizePanels: (matches, size) => {
      sizes.push({ matches, size })
    },
  }
  return layout
}

/** Fails unless the element's box lies inside the window. */
export function boxOutsideWindow(element: Element) {
  const box = element.getBoundingClientRect()
  const outside =
    box.left < 0 || box.top < 0 || box.right > window.innerWidth || box.bottom > window.innerHeight
  return outside
    ? `${String(box.left)},${String(box.top)} to ${String(box.right)},${String(box.bottom)} in ${String(window.innerWidth)} × ${String(window.innerHeight)}`
    : null
}
