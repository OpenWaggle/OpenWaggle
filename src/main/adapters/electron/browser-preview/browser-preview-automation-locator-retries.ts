import { matchBy } from '@diegogbrisa/ts-match'
import type { BrowserPreviewAutomationTypeInput } from '@shared/types/browser-preview-automation'
import type { BrowserPreviewAutomationActionContext } from './browser-preview-automation-control'
import { browserPreviewAutomationDelay } from './browser-preview-automation-delay'
import { browserPreviewTypePageInput } from '../../browser-preview/browser-preview-automation-page-inputs'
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

export async function retryBrowserPreviewClickPoint(
  context: BrowserPreviewAutomationActionContext,
  locator: string,
) {
  while (true) {
    const outcome = decodeBrowserPreviewClickPointOutcome(
      await context.callPageFunction(browserPreviewPageClickPoint, { locator }),
    )
    const point = matchBy(outcome, 'kind')
      .with('point', ({ x, y }) => ({ x, y }))
      .with('not-found', () => null)
      .with('invalid-selector', ({ message }) => {
        throw new Error(`Browser preview locator was invalid: ${message}`)
      })
      .with('runtime-missing', throwBrowserPreviewRuntimeMissing)
      .exhaustive()
    if (point !== null) return point
    await browserPreviewAutomationDelay(
      Math.min(RETRY_POLL_INTERVAL_MS, context.remainingTimeMs()),
      context.signal,
    )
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
