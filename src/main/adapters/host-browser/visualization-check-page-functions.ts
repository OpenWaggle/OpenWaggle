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

/** Runs in the frame: whether any text the person can see is on the page. */
export function probeVisualizationText() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const parent = node.parentElement
    if (parent === null || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(parent.tagName)) continue
    if ((node.textContent ?? '').trim().length === 0) continue
    if (parent.checkVisibility({ checkOpacity: true })) return true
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
