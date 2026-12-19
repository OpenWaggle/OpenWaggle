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
const HALF = 2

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

/**
 * Settles with `work`, or rejects as soon as Stop aborts `signal`. Playwright cannot cancel a call
 * it started, so what it still waits for goes on until its own timeout, but the action never takes
 * its next step. Only waits run under it: finding an element, a trial click. What acts is a mouse
 * or keyboard event, or a call on an element already found, none of which waits, and each runs
 * right after `throwIfStopped`. A locator's own click or fill would wait for its element again
 * and could land after Stop, so no action uses one.
 */
function untilStopped<A>(signal: AbortSignal, work: Promise<A>) {
  if (signal.aborted) return Promise.reject(stopReason(signal))
  return new Promise<A>((resolve, reject) => {
    const onAbort = () => reject(stopReason(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

function stopReason(signal: AbortSignal) {
  return signal.reason instanceof Error
    ? signal.reason
    : new Error('The browser action was stopped.')
}

/** What is left of an action's one timeout, for its next wait: each wait does not get it anew. */
function remaining(deadline: number) {
  return Math.max(1, deadline - Date.now())
}

function throwIfStopped(signal: AbortSignal) {
  if (signal.aborted) throw stopReason(signal)
}

/** The located element, found without acting on it. One found only after Stop is let go. */
function locatedElement(page: Page, locator: string, timeout: number, signal: AbortSignal) {
  const found = page.locator(locator).elementHandle({ timeout })
  void found.then(
    (element) => {
      if (signal.aborted) void element.dispose()
    },
    () => undefined,
  )
  return untilStopped(signal, found)
}

export async function clickHeadlessBrowserPage(
  tab: HeadlessBrowserTab,
  input: BrowserPreviewAutomationClickInput,
  signal: AbortSignal,
) {
  validateBrowserPreviewAutomationClick(input)
  const timeout = validateBrowserPreviewAutomationTimeout(input.timeoutMs)
  const locator = browserPreviewAutomationLocator(input)
  if (locator !== null) {
    const deadline = Date.now() + timeout
    const target = tab.page.locator(locator)
    // A trial click scrolls the element into view and waits until it can take the click at its
    // centre, and clicks nothing. The click itself goes to that point, which waits for nothing.
    await untilStopped(signal, target.click({ timeout, trial: true }))
    const box = await untilStopped(signal, target.boundingBox({ timeout: remaining(deadline) }))
    if (box === null) throw new Error('The element to click is no longer visible.')
    throwIfStopped(signal)
    await tab.page.mouse.click(box.x + box.width / HALF, box.y + box.height / HALF)
    return
  }
  const x = input.x ?? 0
  const y = input.y ?? 0
  const viewport = viewportSize(tab.page)
  if (x < 0 || y < 0 || (viewport && (x > viewport.width || y > viewport.height))) {
    throw new Error('Browser preview click coordinates are outside the page viewport.')
  }
  throwIfStopped(signal)
  await tab.page.mouse.click(x, y)
}

/**
 * Types into the located element, or the focused one. `clear` replaces what it holds, selecting
 * it all and deleting it first; otherwise the text goes in at the caret, as typing it would, with
 * one `input` event.
 */
export async function typeIntoHeadlessBrowserPage(
  tab: HeadlessBrowserTab,
  input: BrowserPreviewAutomationTypeInput,
  signal: AbortSignal,
) {
  validateBrowserPreviewAutomationType(input)
  const timeout = validateBrowserPreviewAutomationTimeout(input.timeoutMs)
  const locator = browserPreviewAutomationLocator(input)
  if (locator !== null) {
    const deadline = Date.now() + timeout
    const state = input.clear === true ? 'visible' : 'attached'
    await untilStopped(signal, tab.page.locator(locator).first().waitFor({ state, timeout }))
    const element = await locatedElement(tab.page, locator, remaining(deadline), signal)
    try {
      if (input.clear === true && !(await untilStopped(signal, element.isEditable()))) {
        throw new Error('The element to type into is not editable.')
      }
      throwIfStopped(signal)
      await element.focus()
    } finally {
      void element.dispose()
    }
  }
  throwIfStopped(signal)
  if (input.clear === true) {
    await untilStopped(signal, tab.page.keyboard.press('ControlOrMeta+A'))
    throwIfStopped(signal)
    await untilStopped(signal, tab.page.keyboard.press('Delete'))
    throwIfStopped(signal)
  }
  if (input.text.length > 0) await tab.page.keyboard.insertText(input.text)
}

export async function pressHeadlessBrowserKey(
  tab: HeadlessBrowserTab,
  input: BrowserPreviewAutomationPressInput,
  signal: AbortSignal,
) {
  if (input.key.trim().length === 0 || input.key.length > MAX_KEY_LENGTH) {
    throw new Error('Browser preview key must be a non-empty supported key name.')
  }
  throwIfStopped(signal)
  await tab.page.keyboard.press([...(input.modifiers ?? []), input.key].join('+'))
}

export async function scrollHeadlessBrowserPage(
  tab: HeadlessBrowserTab,
  input: BrowserPreviewAutomationScrollInput,
  signal: AbortSignal,
) {
  validateBrowserPreviewAutomationScroll(input)
  const delta = { x: input.deltaX ?? 0, y: input.deltaY ?? 0 }
  const locator = browserPreviewAutomationLocator(input)
  throwIfStopped(signal)
  if (locator === null) {
    await tab.page.evaluate(scrollWindow, delta)
    return
  }
  const timeout = BROWSER_PREVIEW_AUTOMATION_LIMITS.DEFAULT_TIMEOUT_MS
  const element = await locatedElement(tab.page, locator, timeout, signal)
  try {
    throwIfStopped(signal)
    await element.evaluate(scrollElement, delta)
  } finally {
    void element.dispose()
  }
}

/** The agent's own expression, through the one sender of agent code the desktop browser uses. */
export async function evaluateInHeadlessBrowserPage(
  session: HeadlessBrowserSession,
  tab: HeadlessBrowserTab,
  input: BrowserPreviewAutomationEvaluateInput,
  signal: AbortSignal,
) {
  if (input.expression.trim().length === 0) {
    throw new Error('Evaluation expression cannot be blank.')
  }
  if (input.expression.length > BROWSER_PREVIEW_AUTOMATION_LIMITS.EXPRESSION_LENGTH) {
    throw new Error('Evaluation expression exceeded the 64 KB limit.')
  }
  const cdp = await untilStopped(signal, headlessBrowserCdp(session, tab))
  throwIfStopped(signal)
  const value = await evaluateBrowserPreviewAgentExpression(
    // `command` pairs each method with its own params, so one call sends either command. Stop
    // between compiling and running the expression runs none of it.
    async (command) => {
      throwIfStopped(signal)
      return untilStopped(signal, cdp.send(command.method, command.params))
    },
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
  signal: AbortSignal,
) {
  validateBrowserPreviewAutomationWait(input)
  const timeout = validateBrowserPreviewAutomationTimeout(input.timeoutMs)
  const deadline = Date.now() + timeout
  const locator = browserPreviewAutomationLocator(input)
  try {
    if (locator !== null) {
      await untilStopped(
        signal,
        tab.page.locator(locator).first().waitFor({ state: 'attached', timeout }),
      )
    }
    if (input.text !== undefined || input.urlIncludes !== undefined) {
      await untilStopped(
        signal,
        tab.page.waitForFunction(
          pageMatches,
          { text: input.text ?? null, urlIncludes: input.urlIncludes ?? null },
          { timeout: remaining(deadline), polling: WAIT_POLL_INTERVAL_MS },
        ),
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
