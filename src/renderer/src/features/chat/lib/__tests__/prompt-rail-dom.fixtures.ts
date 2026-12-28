import { vi } from 'vitest'
import { PromptRail } from '../prompt-rail'
import { PROMPT_RAIL_HOST } from '../prompt-rail-host'
import type { PromptRailActive } from '../prompt-rail-input'

export const VIEWPORT_HEIGHT = 500
export const PROMPT_HEIGHT = 100
export const REPLY_HEIGHT = 900
export const TURN_HEIGHT = PROMPT_HEIGHT + REPLY_HEIGHT
export const MARKER_HEIGHT = 10
/** Where the rail's list starts, from the top of the window. */
export const LIST_TOP = 100

const ROW_KEY_ATTRIBUTE = 'data-transcript-row-key'

interface WorldOptions {
  readonly prompts: number
  /** Height of the rail's list; one too short for its markers scrolls. Default: it fits. */
  readonly listHeight?: number
  /** Prompts the Host still holds: they have markers and no mounted rows. Default: none. */
  readonly unmounted?: number
}

function place(element: HTMLElement, box: () => DOMRect) {
  element.getBoundingClientRect = box
}

/**
 * A transcript and a rail's list of markers in jsdom, with the geometry a browser gives them: each
 * turn is a 100px prompt above a 900px reply in a 500px viewport, and markers are 10px tall.
 */
export function railWorld(options: WorldOptions) {
  const state = { scrollTop: 0, gutter: 48 }
  const scroller = document.createElement('div')
  const content = document.createElement('div')
  // The column holds the rows and, after them, the end space the viewport sizes.
  const rows = document.createElement('div')
  const endSpace = document.createElement('div')
  content.append(rows, endSpace)
  const list = document.createElement('div')
  list.id = 'rail'
  scroller.append(content)
  document.body.append(scroller, list)
  place(scroller, () => new DOMRect(0, 0, 1200, VIEWPORT_HEIGHT))
  Object.defineProperties(scroller, {
    clientHeight: { get: () => VIEWPORT_HEIGHT },
    scrollTop: {
      get: () => state.scrollTop,
      set: (value: number) => {
        state.scrollTop = value
      },
    },
  })

  const keys = Array.from({ length: options.prompts }, (_, index) => `message:u${String(index)}`)
  function mountRow(key: string, top: number, height: number) {
    const row = document.createElement('div')
    row.setAttribute(ROW_KEY_ATTRIBUTE, key)
    row.setAttribute('data-chat-content-frame', 'transcript-row')
    place(row, () => new DOMRect(state.gutter, top - state.scrollTop, 720, height))
    rows.append(row)
    return row
  }
  const bubbles = keys.slice(options.unmounted ?? 0).map((key, index) => {
    const bubble = document.createElement('div')
    bubble.setAttribute('data-user-message-bubble', '')
    bubble.animate = vi.fn()
    mountRow(key, index * TURN_HEIGHT, PROMPT_HEIGHT).append(bubble)
    mountRow(`${key}:reply`, index * TURN_HEIGHT + PROMPT_HEIGHT, REPLY_HEIGHT)
    return bubble
  })

  for (const _ of keys) {
    const marker = document.createElement('button')
    marker.tabIndex = -1
    list.append(marker)
  }
  let listScrollTop = 0
  place(list, () => new DOMRect(12, LIST_TOP, 36, list.clientHeight))
  Object.defineProperties(list, {
    scrollHeight: { get: () => list.children.length * MARKER_HEIGHT },
    clientHeight: { get: () => options.listHeight ?? list.children.length * MARKER_HEIGHT },
    scrollTop: {
      get: () => listScrollTop,
      set: (value: number) => {
        listScrollTop = value
      },
    },
  })
  list.setPointerCapture = vi.fn()

  const view = {
    setShown: vi.fn<(shown: boolean) => void>(),
    setActive: vi.fn<(active: PromptRailActive | null) => void>(),
  }
  const transcript = {
    scroller,
    content,
    rows,
    navigateTo: vi.fn<(key: string, smooth: boolean) => void>(),
    resolveKey: vi.fn<(key: string) => string>((key) => key),
    wheel: vi.fn<(deltaY: number) => void>(),
  }
  const rail = new PromptRail(transcript, view, PROMPT_RAIL_HOST)
  rail.attach(list)
  rail.setItems(keys)

  const marked = (attribute: string) =>
    Array.from(list.children).flatMap((marker, index) =>
      marker.hasAttribute(attribute) ? [index] : [],
    )
  return {
    rail,
    list,
    scroller,
    content,
    endSpace,
    view,
    transcript,
    keys,
    bubbles,
    /** Scrolls the transcript and lets the rail read it, as its frame callback does. */
    scrollTo: (scrollTop: number) => {
      state.scrollTop = scrollTop
      rail.refresh()
    },
    setGutter: (gutter: number) => {
      state.gutter = gutter
      rail.refresh()
    },
    /** A pointer over the middle of this marker. */
    pointer: (index: number, buttons = 0) => ({
      pointerId: 1,
      button: 0,
      buttons,
      clientY: LIST_TOP + index * MARKER_HEIGHT + MARKER_HEIGHT / 2 - list.scrollTop,
    }),
    marker: (index: number) => {
      const marker = list.children[index]
      if (!(marker instanceof HTMLElement)) throw new Error(`No marker ${String(index)}`)
      return marker
    },
    /** Indices of the markers lit as in view. */
    lit: () => marked('aria-current'),
    active: () => marked('data-active'),
    near: () =>
      Array.from(list.children)
        .map((marker) => marker.getAttribute('data-near') ?? '-')
        .join(''),
    tabStops: () =>
      Array.from(list.children).flatMap((marker, index) =>
        marker.getAttribute('tabindex') === '0' ? [index] : [],
      ),
  }
}

/** jsdom has no `matchMedia`; the rail asks it whether the system prefers reduced motion. */
export function stubMotionPreference(reduced: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: reduced })),
  )
}
