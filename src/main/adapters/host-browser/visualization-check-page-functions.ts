/**
 * Functions the Visualization check runs in its browser pages, as Playwright hands each one's own
 * text and its arguments to the page. Each runs there, not here, so it must be self-contained: it
 * may use its parameters, its own locals and the page's globals, and nothing else from this
 * process. This module therefore declares only types and exported functions, none of which calls
 * another (visualization-check-page-functions.unit.test.ts checks that), and the functions use no
 * function of their own, which a bundler's name-keeping would wrap in a helper the page lacks.
 * The check decodes what each returns (visualization-check-snapshot.ts).
 */

/** What the page holds for the check (check-host-entry.ts defines it on `window`). */
declare global {
  interface Window {
    readonly visualizationCheckHost?: {
      readonly snapshot: () => unknown
      readonly pingNow: () => void
    }
  }
}

/**
 * The host page's record of its frame: ready, ended, errors, height, heartbeat answers. Right after
 * the page commits its script has not run yet, which is `'missing'`, not a hung page.
 */
export function readVisualizationCheckHost() {
  const host = window.visualizationCheckHost
  return host === undefined ? 'missing' : host.snapshot()
}

/** Asks the frame for a heartbeat answer now. */
export function pingVisualizationCheckHost() {
  const host = window.visualizationCheckHost
  if (host !== undefined) host.pingNow()
}

/** Runs in the frame: how tall the page is. */
export function readVisualizationHeight() {
  const body = document.body
  const bodyHeight = body === null ? 0 : body.getBoundingClientRect().height
  return Math.ceil(Math.max(bodyHeight, document.documentElement.scrollHeight))
}

/**
 * Runs in the frame: whether an image, graphic, canvas, video, frame or control that the person
 * can see has room on the page.
 */
export function probeVisualizationReplacedElements() {
  const selector = 'img, svg, canvas, video, iframe, input, button, select, textarea'
  for (const element of document.querySelectorAll(selector)) {
    const rect = element.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0 && element.checkVisibility({ checkOpacity: true })) {
      return true
    }
  }
  return false
}

/** Which visible container edge text or controls sit too close to, and by how many pixels. */
export interface VisualizationEdgeProximity {
  readonly edge: 'left' | 'top' | 'right' | 'bottom'
  readonly distancePx: number
}

/** Visible text that overflows the frame or is clipped horizontally by an ancestor. */
export interface VisualizationHorizontalTextOverflow {
  readonly sample: string
  readonly kind: 'frame-overflow' | 'clipped'
  readonly overflowPx: number
}

/** Runs in the frame: whether any text the person can see is on the page. */
export function probeVisualizationText() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const parent = node.parentElement
    if (parent === null || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(parent.tagName)) continue
    if ((node.textContent ?? '').trim().length === 0) continue
    if (!parent.checkVisibility({ checkOpacity: true })) continue
    const style = getComputedStyle(parent)
    const rect = parent.getBoundingClientRect()
    const clippedEmpty =
      style.display !== 'contents' &&
      (rect.width <= 0 || rect.height <= 0) &&
      (style.overflowX !== 'visible' || style.overflowY !== 'visible')
    if (!clippedEmpty) return true
  }
  return false
}

/** Runs in the frame: whether a filled or bordered box with room is on the page. */
export function probeVisualizationBoxes() {
  const MIN_BOX_SIZE = 8
  for (const element of document.body.querySelectorAll('*')) {
    const rect = element.getBoundingClientRect()
    if (rect.width < MIN_BOX_SIZE || rect.height < MIN_BOX_SIZE) continue
    if (!element.checkVisibility({ checkOpacity: true })) continue
    const style = getComputedStyle(element)
    const filled =
      style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent'
    if (filled || style.backgroundImage !== 'none' || parseFloat(style.borderTopWidth) > 0) {
      return true
    }
  }
  return false
}

/**
 * Runs in the frame: whether visible text or interactive controls sit within `edgeThresholdPx` of
 * an enclosing visible bordered or filled container's inner edge.
 */
export function probeVisualizationContainerEdgeProximity(edgeThresholdPx: number) {
  const MIN_CONTAINER_WIDTH = 80
  const MIN_CONTAINER_HEIGHT = 32
  const SKIP_CONTAINER =
    'button,input,select,textarea,a,span,code,label,svg,img,canvas,video,iframe,table,thead,tbody,tfoot,tr,[data-full-bleed]'
  const SKIP_TEXT_ANCESTOR = 'script,style,noscript,option,.sr-only,button,a,svg'
  let closest: VisualizationEdgeProximity | null = null
  let minDistance = edgeThresholdPx
  for (const boxEl of document.body.querySelectorAll('*')) {
    const box = boxEl.getBoundingClientRect()
    const eligible = [
      box.width >= MIN_CONTAINER_WIDTH,
      box.height >= MIN_CONTAINER_HEIGHT,
      !boxEl.matches(SKIP_CONTAINER),
      boxEl.checkVisibility({ checkOpacity: true }),
    ]
    if (eligible.includes(false)) continue
    const style = getComputedStyle(boxEl)
    const fillFlag = ['rgba(0, 0, 0, 0)', 'transparent'].includes(style.backgroundColor) ? 0 : 1
    const bl = parseFloat(style.borderLeftWidth)
    const bt = parseFloat(style.borderTopWidth)
    const br = parseFloat(style.borderRightWidth)
    const bb = parseFloat(style.borderBottomWidth)
    if (fillFlag + bl + bt + br + bb <= 0) continue
    const rects: DOMRect[] = []
    const walker = document.createTreeWalker(boxEl, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const parent = node.parentElement
      const textVisible =
        parent !== null &&
        ![
          Boolean(node.textContent?.trim()),
          !parent.closest(SKIP_TEXT_ANCESTOR),
          parent.checkVisibility({ checkOpacity: true }),
        ].includes(false)
      if (!textVisible) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      rects.push(range.getBoundingClientRect())
    }
    for (const control of boxEl.querySelectorAll('button, input, select, textarea, a[href]')) {
      if (
        [!control.closest('.sr-only'), control.checkVisibility({ checkOpacity: true })].includes(
          false,
        )
      ) {
        continue
      }
      rects.push(control.getBoundingClientRect())
    }
    for (const rect of rects) {
      if (rect.width * rect.height <= 0) continue
      const edges = [
        ['left', rect.left - (box.left + bl), fillFlag + bl],
        ['top', rect.top - (box.top + bt), fillFlag + bt],
        ['right', box.right - br - rect.right, fillFlag + br],
        ['bottom', box.bottom - bb - rect.bottom, fillFlag + bb],
      ] as const
      for (const [edge, distance, bounded] of edges) {
        if ([bounded > 0, distance >= 0, distance < minDistance].includes(false)) continue
        minDistance = Math.floor(distance)
        closest = { edge, distancePx: minDistance }
      }
    }
  }
  return closest
}

/** Runs in the frame: whether visible text overflows the frame horizontally outside scroll boxes. */
export function probeVisualizationFrameTextOverflow() {
  const TOLERANCE_PX = 2
  const MAX_SAMPLE_LENGTH = 60
  const frameWidth = document.documentElement.clientWidth
  if (frameWidth <= 0) return null
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const parent = node.parentElement
    const text = node.textContent?.trim() ?? ''
    if (!text || !parent?.checkVisibility({ checkOpacity: true })) continue
    if (parent.closest('script, style, noscript, option, .sr-only')) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const rect = range.getBoundingClientRect()
    const overflow = Math.max(rect.right - frameWidth, -rect.left)
    if (rect.width <= 0 || overflow <= TOLERANCE_PX) continue
    let contained = false
    for (
      let el: Element | null = parent;
      el && el !== document.documentElement;
      el = el.parentElement
    ) {
      if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(el).overflowX)) {
        contained = true
        break
      }
    }
    if (!contained) {
      return {
        sample: text.slice(0, MAX_SAMPLE_LENGTH),
        kind: 'frame-overflow',
        overflowPx: Math.ceil(overflow),
      } satisfies VisualizationHorizontalTextOverflow
    }
  }
  return null
}

/** Runs in the frame: whether visible text is clipped horizontally by an overflow:hidden box. */
export function probeVisualizationClippedText() {
  const TOLERANCE_PX = 2
  const MAX_SAMPLE_LENGTH = 60
  for (const element of document.body.querySelectorAll('*')) {
    if (element.closest('.sr-only') || !element.checkVisibility({ checkOpacity: true })) continue
    const style = getComputedStyle(element)
    if (!['hidden', 'clip'].includes(style.overflowX) || style.textOverflow === 'ellipsis') continue
    if (
      element instanceof HTMLElement &&
      element.scrollWidth <= element.clientWidth + TOLERANCE_PX
    ) {
      continue
    }
    const box = element.getBoundingClientRect()
    if (box.width * box.height <= 0) continue
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? ''
      if (!text) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const rect = range.getBoundingClientRect()
      const overflow = Math.max(rect.right - box.right, box.left - rect.left)
      if (rect.width > 0 && overflow > TOLERANCE_PX) {
        return {
          sample: text.slice(0, MAX_SAMPLE_LENGTH),
          kind: 'clipped',
          overflowPx: Math.ceil(overflow),
        } satisfies VisualizationHorizontalTextOverflow
      }
    }
  }
  return null
}
