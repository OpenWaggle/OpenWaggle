import { BROWSER_PREVIEW_AUTOMATION_LIMITS } from '@shared/types/browser-preview-automation'
import { browserPreviewPageSnapshot } from '../electron/browser-preview/browser-preview-automation-page-functions'
import {
  boundedBrowserPreviewAccessibilityTree,
  decodeBrowserPreviewPageSnapshot,
} from '../electron/browser-preview/browser-preview-automation-page-results'
import {
  headlessBrowserCdp,
  type HeadlessBrowserSession,
  type HeadlessBrowserTab,
} from './headless-browser-tabs'

/** The bounds the desktop snapshot keeps its screenshot within (browser-preview-automation-snapshot.ts). */
const MAX_SCREENSHOT_WIDTH = 1_280
const MAX_SCREENSHOT_HEIGHT = 2_000
const MAX_SCREENSHOT_PIXELS = 1_024 * 768
const PI_INLINE_IMAGE_MAX_BASE64_BYTES = 4.5 * 1_024 * 1_024
const ACCESSIBILITY_TREE_DEPTH = 8

/** The scale that keeps a `width` by `height` capture within the inline image bounds. */
export function headlessScreenshotScale(width: number, height: number) {
  return Math.min(
    1,
    Math.sqrt(MAX_SCREENSHOT_PIXELS / (width * height)),
    MAX_SCREENSHOT_WIDTH / width,
    MAX_SCREENSHOT_HEIGHT / height,
  )
}

async function viewportScreenshot(session: HeadlessBrowserSession, tab: HeadlessBrowserTab) {
  const size = tab.page.viewportSize()
  if (size === null || size.width <= 0 || size.height <= 0) return null
  const scale = headlessScreenshotScale(size.width, size.height)
  const cdp = await headlessBrowserCdp(session, tab)
  const { data } = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, width: size.width, height: size.height, scale },
  })
  if (data.length >= PI_INLINE_IMAGE_MAX_BASE64_BYTES) {
    throw new Error('Browser preview screenshot exceeded the inline image limit.')
  }
  return {
    mimeType: 'image/png' as const,
    data,
    width: Math.max(1, Math.floor(size.width * scale)),
    height: Math.max(1, Math.floor(size.height * scale)),
  }
}

/**
 * The same snapshot the desktop browser answers: the page's text and elements from the same page
 * function, its accessibility tree, and a screenshot within the same bounds. A headless page always
 * paints, so a screenshot is always there.
 */
export async function captureHeadlessBrowserSnapshot(
  session: HeadlessBrowserSession,
  tab: HeadlessBrowserTab,
) {
  const cdp = await headlessBrowserCdp(session, tab)
  const [pageData, accessibility, screenshot] = await Promise.all([
    tab.page.evaluate(browserPreviewPageSnapshot, {
      interactiveElements: BROWSER_PREVIEW_AUTOMATION_LIMITS.INTERACTIVE_ELEMENTS,
      visibleTextLength: BROWSER_PREVIEW_AUTOMATION_LIMITS.VISIBLE_TEXT_LENGTH,
    }),
    cdp.send('Accessibility.getFullAXTree', { depth: ACCESSIBILITY_TREE_DEPTH }),
    viewportScreenshot(session, tab),
  ])
  return {
    ...decodeBrowserPreviewPageSnapshot(pageData),
    accessibilityTree: boundedBrowserPreviewAccessibilityTree(accessibility),
    consoleEntries: [...tab.consoleEntries],
    networkEntries: [...tab.networkEntries],
    actionTimeline: [...tab.actions],
    screenshot,
  }
}
