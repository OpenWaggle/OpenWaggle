import type { BrowserPreviewAutomationOpenInput } from '@shared/types/browser-preview-automation'
import * as Effect from 'effect/Effect'
import {
  BrowserPreviewActionRefusedError,
  type BrowserPreviewAutomationScope,
  type BrowserPreviewAutomationServiceShape,
} from '../../ports/browser-preview-automation-service'
import type { SettingsServiceShape } from '../../services/settings-service'
import {
  resolveBrowserPreviewAutomationNavigationUrl,
  resolveBrowserPreviewAutomationViewport,
  validateBrowserPreviewAutomationOpen,
  validateBrowserPreviewAutomationTimeout,
} from '../browser-preview/browser-preview-automation-validation'
import {
  browserPreviewAutomationPrecondition,
  createBrowserPreviewAutomationAccessGuard,
} from '../browser-preview/browser-preview-automation-effects'
import {
  clickHeadlessBrowserPage,
  evaluateInHeadlessBrowserPage,
  pressHeadlessBrowserKey,
  scrollHeadlessBrowserPage,
  typeIntoHeadlessBrowserPage,
  waitForHeadlessBrowserPage,
} from './headless-browser-page-actions'
import { captureHeadlessBrowserSnapshot } from './headless-browser-snapshot'
import {
  findHeadlessBrowserTab,
  HEADLESS_FILL_VIEWPORT,
  type HeadlessBrowserSession,
  type HeadlessBrowserTab,
  headlessBrowserStatus,
} from './headless-browser-tabs'
import {
  type HeadlessBrowserPoolInput,
  makeHeadlessBrowserPool,
  openHeadlessBrowserTab,
  toError,
} from './headless-browser-pool'

const RECORDING_REFUSAL =
  "The Session Host's headless browser does not record. Recording needs the desktop app's browser: open the desktop app on this Session and try again."

const NAVIGATION_READINESS = {
  load: 'load',
  domContentLoaded: 'domcontentloaded',
  none: 'commit',
} as const

export interface HeadlessBrowserPreviewAutomationInput extends HeadlessBrowserPoolInput {
  readonly settings: SettingsServiceShape
}

/** Opens a tab, or brings back and reloads the current one, as the desktop browser does. */
function openHeadlessBrowser(
  pool: ReturnType<typeof makeHeadlessBrowserPool>,
  scope: BrowserPreviewAutomationScope,
  openInput: BrowserPreviewAutomationOpenInput,
) {
  return Effect.gen(function* () {
    const existingSession = pool.find(scope)
    const { target, url } = yield* browserPreviewAutomationPrecondition(() => {
      const canonicalUrl = validateBrowserPreviewAutomationOpen(openInput)
      const existing = findHeadlessBrowserTab(existingSession, openInput)
      if (openInput.tabId !== undefined && !existing) {
        throw new Error(`Browser preview "${openInput.tabId}" was not found for this session.`)
      }
      const reused = openInput.reuseExistingTab === false ? undefined : existing
      const address = canonicalUrl ?? reused?.page.url()
      if (!address) throw new Error('A URL is required to create the first browser preview.')
      return { target: reused, url: canonicalUrl === null ? null : address }
    })
    const session = yield* pool.sessionFor(scope)
    pool.touch()
    return yield* Effect.tryPromise({
      try: async () => {
        const tab = target ?? (await openHeadlessBrowserTab(session))
        session.currentTabId = tab.id
        if (url !== null) await tab.page.goto(url, { waitUntil: 'domcontentloaded' })
        return headlessBrowserStatus(tab)
      },
      catch: toError,
    })
  })
}

/**
 * The agent's browser tools when no desktop app is connected (ADR 0094): a headless Chrome the
 * Session Host owns, one browser context per Session so Sessions share no cookies, and tabs the
 * agent opens and reads as it would in the desktop app's browser. Nobody sees these tabs, and
 * they do not record.
 */
export function makeHeadlessBrowserPreviewAutomationService(
  input: HeadlessBrowserPreviewAutomationInput,
) {
  const withAgentAccess = createBrowserPreviewAutomationAccessGuard(input.settings)
  const pool = makeHeadlessBrowserPool(input)
  const { onTab } = pool
  const sessionOf = pool.find

  const guardedOnTab = <A>(
    scope: BrowserPreviewAutomationScope,
    target: { readonly tabId?: string },
    action: string,
    run: (
      session: HeadlessBrowserSession,
      tab: HeadlessBrowserTab,
      signal: AbortSignal,
    ) => Promise<A>,
  ) => withAgentAccess(onTab(scope, target, action, run))

  const shape: BrowserPreviewAutomationServiceShape = {
    status: (scope, target) =>
      withAgentAccess(
        Effect.promise(() =>
          headlessBrowserStatus(findHeadlessBrowserTab(sessionOf(scope), target)),
        ),
      ),
    open: (scope, openInput) => withAgentAccess(openHeadlessBrowser(pool, scope, openInput)),
    navigate: (scope, navigateInput) =>
      withAgentAccess(
        Effect.gen(function* () {
          const { url, timeout } = yield* browserPreviewAutomationPrecondition(() => ({
            url: resolveBrowserPreviewAutomationNavigationUrl(navigateInput),
            timeout: validateBrowserPreviewAutomationTimeout(navigateInput.timeoutMs),
          }))
          return yield* onTab(scope, navigateInput, 'navigate', async (_session, tab) => {
            await tab.page.goto(url, {
              waitUntil: NAVIGATION_READINESS[navigateInput.readiness ?? 'load'],
              timeout,
            })
            return headlessBrowserStatus(tab)
          })
        }),
      ),
    resize: (scope, resizeInput) =>
      withAgentAccess(
        Effect.gen(function* () {
          const viewport = yield* browserPreviewAutomationPrecondition(() =>
            resolveBrowserPreviewAutomationViewport(resizeInput),
          )
          return yield* onTab(scope, resizeInput, 'resize', async (_session, tab) => {
            await tab.page.setViewportSize(
              viewport.mode === 'fill' ? HEADLESS_FILL_VIEWPORT : viewport,
            )
            tab.viewport = viewport
            return { tabId: tab.id, viewport }
          })
        }),
      ),
    setAppearance: (scope, appearanceInput) =>
      guardedOnTab(scope, appearanceInput, 'set-appearance', async (_session, tab) => {
        const colorScheme = appearanceInput.colorScheme
        await tab.page.emulateMedia({ colorScheme: colorScheme === 'system' ? null : colorScheme })
        tab.appearance = colorScheme
        return { tabId: tab.id, colorScheme }
      }),
    snapshot: (scope, target) =>
      guardedOnTab(scope, target, 'snapshot', (session, tab) =>
        captureHeadlessBrowserSnapshot(session, tab),
      ),
    click: (scope, clickInput) =>
      guardedOnTab(scope, clickInput, 'click', (_session, tab, signal) =>
        clickHeadlessBrowserPage(tab, clickInput, signal),
      ),
    type: (scope, typeInput) =>
      guardedOnTab(scope, typeInput, 'type', (_session, tab, signal) =>
        typeIntoHeadlessBrowserPage(tab, typeInput, signal),
      ),
    press: (scope, pressInput) =>
      guardedOnTab(scope, pressInput, 'press', (_session, tab, signal) =>
        pressHeadlessBrowserKey(tab, pressInput, signal),
      ),
    scroll: (scope, scrollInput) =>
      guardedOnTab(scope, scrollInput, 'scroll', (_session, tab, signal) =>
        scrollHeadlessBrowserPage(tab, scrollInput, signal),
      ),
    evaluate: (scope, evaluateInput) =>
      guardedOnTab(scope, evaluateInput, 'evaluate', (session, tab, signal) =>
        evaluateInHeadlessBrowserPage(session, tab, evaluateInput, signal),
      ),
    waitFor: (scope, waitInput) =>
      guardedOnTab(scope, waitInput, 'wait-for', (_session, tab, signal) =>
        waitForHeadlessBrowserPage(tab, waitInput, signal),
      ),
    startRecording: () =>
      withAgentAccess(Effect.fail(new BrowserPreviewActionRefusedError(RECORDING_REFUSAL))),
    stopRecording: () =>
      withAgentAccess(Effect.fail(new BrowserPreviewActionRefusedError(RECORDING_REFUSAL))),
  }

  return {
    service: shape,
    close: pool.close,
    /** The browser for a Visualization check, which never waits for a download (ADR 0111). */
    acquireVisualizationBrowser: () => Effect.runPromise(pool.acquireWithoutWaiting),
  }
}
