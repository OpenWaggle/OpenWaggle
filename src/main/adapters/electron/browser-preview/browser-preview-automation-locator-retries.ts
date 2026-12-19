import { matchBy } from '@diegogbrisa/ts-match'
import type { BrowserPreviewAutomationTypeInput } from '@shared/types/browser-preview-automation'
import { BrowserPreviewActionNotPerformedError } from '../../../ports/browser-preview-automation-service'
import type { BrowserPreviewAutomationActionContext } from './browser-preview-automation-control'
import { browserPreviewAutomationDelay } from './browser-preview-automation-delay'
import { browserPreviewTypePageInput } from '../../browser-preview/browser-preview-automation-page-inputs'
import { BrowserPreviewAutomationInterruptedError } from './browser-preview-automation-interruption'
import {
  browserPreviewPageClickPoint,
  browserPreviewPageType,
} from '../../browser-preview/browser-preview-automation-page-functions'
import {
  decodeBrowserPreviewActionOutcome,
  decodeBrowserPreviewClickPointOutcome,
  throwBrowserPreviewRuntimeMissing,
} from '../../browser-preview/browser-preview-automation-page-results'

/**
 * The locator actions' retries: each polls its page function until the target is there and
 * actionable, a locator is refused, or the action's deadline ends it.
 */
const RETRY_POLL_INTERVAL_MS = 100

/**
 * How long before its deadline a click stops looking for a target it has not found, so it reports
 * "not found" itself instead of losing the race to the action's timeout (#581). A short timeout
 * keeps most of its time for the search: the reserve is at most a quarter of it.
 */
const NOT_FOUND_REPORT_RESERVE_MS = 250
const NOT_FOUND_REPORT_RESERVE_SHARE = 4

function notFoundReportReserveMs(timeoutMs: number) {
  return Math.min(
    NOT_FOUND_REPORT_RESERVE_MS,
    Math.floor(timeoutMs / NOT_FOUND_REPORT_RESERVE_SHARE),
  )
}

function clickTargetNotFound(locator: string, ending: string) {
  return new BrowserPreviewActionNotPerformedError(
    `Click target not found: no visible, enabled element matched ${JSON.stringify(locator)} ${ending}. Nothing was clicked.`,
  )
}

/**
 * Finds the click point, retrying while the target is missing. Every poll before a point is found
 * returns before acting (`browserPreviewPageClickPoint` scrolls only a found target) and no input
 * is dispatched until this returns, so a search that ends without a target fails definitely.
 */
export async function retryBrowserPreviewClickPoint(
  context: BrowserPreviewAutomationActionContext,
  locator: string,
  timeoutMs: number,
) {
  const reserveMs = notFoundReportReserveMs(timeoutMs)
  let searched = false
  while (true) {
    let answer: unknown
    try {
      answer = await context.callPageFunction(browserPreviewPageClickPoint, { locator })
    } catch (error) {
      if (searched && error instanceof BrowserPreviewAutomationInterruptedError) {
        throw clickTargetNotFound(locator, 'before human input or tab disposal ended the search')
      }
      throw error
    }
    const point = matchBy(decodeBrowserPreviewClickPointOutcome(answer), 'kind')
      .with('point', ({ x, y }) => ({ x, y }))
      .with('not-found', () => null)
      .with('invalid-selector', ({ message }) => {
        throw new Error(`Browser preview locator was invalid: ${message}`)
      })
      .with('runtime-missing', throwBrowserPreviewRuntimeMissing)
      .exhaustive()
    if (point !== null) return point
    searched = true
    const waitMs = context.remainingTimeMs() - reserveMs
    if (waitMs <= 0) throw clickTargetNotFound(locator, `within ${String(timeoutMs)} ms`)
    await browserPreviewAutomationDelay(Math.min(RETRY_POLL_INTERVAL_MS, waitMs), context.signal)
  }
}

export async function retryBrowserPreviewType(
  context: BrowserPreviewAutomationActionContext,
  input: BrowserPreviewAutomationTypeInput,
) {
  while (true) {
    const outcome = decodeBrowserPreviewActionOutcome(
      await context.callPageFunction(browserPreviewPageType, browserPreviewTypePageInput(input)),
    )
    const completed = matchBy(outcome, 'kind')
      .with('ok', () => true)
      .with('not-found', () => false)
      .with('not-editable', () => false)
      .with('invalid-selector', ({ message }) => {
        throw new Error(`Browser preview locator was invalid: ${message}`)
      })
      .with('runtime-missing', throwBrowserPreviewRuntimeMissing)
      .exhaustive()
    if (completed) return
    await browserPreviewAutomationDelay(
      Math.min(RETRY_POLL_INTERVAL_MS, context.remainingTimeMs()),
      context.signal,
    )
  }
}
