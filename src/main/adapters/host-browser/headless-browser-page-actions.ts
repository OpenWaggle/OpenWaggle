import type {
  BrowserPreviewAutomationClickInput,
  BrowserPreviewAutomationEvaluateInput,
  BrowserPreviewAutomationPressInput,
  BrowserPreviewAutomationScrollInput,
  BrowserPreviewAutomationTypeInput,
  BrowserPreviewAutomationWaitInput,
} from '@shared/types/browser-preview-automation'
import { BROWSER_PREVIEW_AUTOMATION_LIMITS } from '@shared/types/browser-preview-automation'
import type { Page } from 'playwright-core'
import { evaluateBrowserPreviewAgentExpression } from '../browser-preview/browser-preview-agent-expression'
import { browserPreviewAutomationLocator } from '../browser-preview/browser-preview-automation-page-inputs'
import {
  validateBrowserPreviewAutomationClick,
  validateBrowserPreviewAutomationScroll,
  validateBrowserPreviewAutomationTimeout,
  validateBrowserPreviewAutomationType,
  validateBrowserPreviewAutomationWait,
} from '../browser-preview/browser-preview-automation-validation'
import {
  headlessBrowserCdp,
  type HeadlessBrowserSession,
  type HeadlessBrowserTab,
} from './headless-browser-tabs'

const MAX_KEY_LENGTH = 64
const WAIT_POLL_INTERVAL_MS = 100

/** The functions below run in the page through Playwright, which sends their own text and data. */
function scrollWindow(delta: { readonly x: number; readonly y: number }) {
  window.scrollBy({ left: delta.x, top: delta.y, behavior: 'instant' })
}

function scrollElement(element: Element, delta: { readonly x: number; readonly y: number }) {
  element.scrollBy({ left: delta.x, top: delta.y, behavior: 'instant' })
}

function pageMatches(condition: {
  readonly text: string | null
  readonly urlIncludes: string | null
}) {
  const body: HTMLElement | null = document.body
  const textMatches = condition.text === null || (body?.innerText ?? '').includes(condition.text)
  const urlMatches = condition.urlIncludes === null || location.href.includes(condition.urlIncludes)
  return textMatches && urlMatches
}

function viewportSize(page: Page) {
  return page.viewportSize()
}

export async function clickHeadlessBrowserPage(
  tab: HeadlessBrowserTab,
  input: BrowserPreviewAutomationClickInput,
) {
  validateBrowserPreviewAutomationClick(input)
  const timeout = validateBrowserPreviewAutomationTimeout(input.timeoutMs)
  const locator = browserPreviewAutomationLocator(input)
  if (locator !== null) {
    await tab.page.locator(locator).click({ timeout })
    return
  }
  const x = input.x ?? 0
  const y = input.y ?? 0
  const viewport = viewportSize(tab.page)
  if (x < 0 || y < 0 || (viewport && (x > viewport.width || y > viewport.height))) {
    throw new Error('Browser preview click coordinates are outside the page viewport.')
  }
  await tab.page.mouse.click(x, y)
}

/**
 * Types into the located element, or the focused one. `clear` replaces what it holds; otherwise
 * the text goes in at the caret, as typing it would, with one `input` event.
 */
export async function typeIntoHeadlessBrowserPage(
  tab: HeadlessBrowserTab,
  input: BrowserPreviewAutomationTypeInput,
) {
  validateBrowserPreviewAutomationType(input)
  const timeout = validateBrowserPreviewAutomationTimeout(input.timeoutMs)
  const locator = browserPreviewAutomationLocator(input)
  if (locator !== null && input.clear === true) {
    await tab.page.locator(locator).fill(input.text, { timeout })
    return
  }
  if (locator !== null) await tab.page.locator(locator).focus({ timeout })
  if (locator === null && input.clear === true) {
    await tab.page.keyboard.press('ControlOrMeta+A')
    await tab.page.keyboard.press('Delete')
  }
  if (input.text.length > 0) await tab.page.keyboard.insertText(input.text)
}

export async function pressHeadlessBrowserKey(
  tab: HeadlessBrowserTab,
  input: BrowserPreviewAutomationPressInput,
) {
  if (input.key.trim().length === 0 || input.key.length > MAX_KEY_LENGTH) {
    throw new Error('Browser preview key must be a non-empty supported key name.')
  }
  await tab.page.keyboard.press([...(input.modifiers ?? []), input.key].join('+'))
}

export async function scrollHeadlessBrowserPage(
  tab: HeadlessBrowserTab,
  input: BrowserPreviewAutomationScrollInput,
) {
  validateBrowserPreviewAutomationScroll(input)
  const delta = { x: input.deltaX ?? 0, y: input.deltaY ?? 0 }
  const locator = browserPreviewAutomationLocator(input)
  if (locator === null) {
    await tab.page.evaluate(scrollWindow, delta)
    return
  }
  await tab.page.locator(locator).evaluate(scrollElement, delta)
}

/** The agent's own expression, through the one sender of agent code the desktop browser uses. */
export async function evaluateInHeadlessBrowserPage(
  session: HeadlessBrowserSession,
  tab: HeadlessBrowserTab,
  input: BrowserPreviewAutomationEvaluateInput,
) {
  if (input.expression.trim().length === 0) {
    throw new Error('Evaluation expression cannot be blank.')
  }
  if (input.expression.length > BROWSER_PREVIEW_AUTOMATION_LIMITS.EXPRESSION_LENGTH) {
    throw new Error('Evaluation expression exceeded the 64 KB limit.')
  }
  const cdp = await headlessBrowserCdp(session, tab)
  const value = await evaluateBrowserPreviewAgentExpression(
    async (command) =>
      command.method === 'Runtime.compileScript'
        ? cdp.send(command.method, command.params)
        : cdp.send(command.method, command.params),
    input,
    BROWSER_PREVIEW_AUTOMATION_LIMITS.DEFAULT_TIMEOUT_MS,
  )
  const serialized = JSON.stringify(value)
  if (
    serialized !== undefined &&
    new TextEncoder().encode(serialized).byteLength > BROWSER_PREVIEW_AUTOMATION_LIMITS.RESULT_BYTES
  ) {
    throw new Error('Browser preview evaluation result exceeded the 64 KB limit.')
  }
  return value
}

export async function waitForHeadlessBrowserPage(
  tab: HeadlessBrowserTab,
  input: BrowserPreviewAutomationWaitInput,
) {
  validateBrowserPreviewAutomationWait(input)
  const timeout = validateBrowserPreviewAutomationTimeout(input.timeoutMs)
  const deadline = Date.now() + timeout
  const locator = browserPreviewAutomationLocator(input)
  try {
    if (locator !== null) {
      await tab.page.locator(locator).first().waitFor({ state: 'attached', timeout })
    }
    if (input.text !== undefined || input.urlIncludes !== undefined) {
      await tab.page.waitForFunction(
        pageMatches,
        { text: input.text ?? null, urlIncludes: input.urlIncludes ?? null },
        { timeout: Math.max(1, deadline - Date.now()), polling: WAIT_POLL_INTERVAL_MS },
      )
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error(`Browser preview condition was not met within ${String(timeout)} ms.`, {
        cause: error,
      })
    }
    throw error
  }
}
