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
} from '../electron/browser-preview/browser-preview-automation-validation'
import {
  browserPreviewAutomationPrecondition,
  createBrowserPreviewAutomationAccessGuard,
} from '../electron/browser-preview/electron-browser-preview-automation-effects'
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
  addHeadlessBrowserTab,
  findHeadlessBrowserTab,
  HEADLESS_FILL_VIEWPORT,
  type HeadlessBrowserSession,
  type HeadlessBrowserTab,
  headlessBrowserStatus,
} from './headless-browser-tabs'
import {
  type HeadlessBrowserPoolInput,
  makeHeadlessBrowserPool,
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
function openHeadlessBrowserTab(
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
        const tab =
          target ??
          addHeadlessBrowserTab(
            session,
            await session.context.newPage(),
            `headless-${crypto.randomUUID()}`,
          )
        session.currentTabId = tab.id
        if (url !== null) await tab.page.goto(url, { waitUntil: 'domcontentloaded' })
        return headlessBrowserStatus(tab)
      },
      catch: toError,
    })
  })
}

/**
 * The agent's browser tools when no desktop app is connected (ADR 0085): a headless Chrome the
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
    run: (session: HeadlessBrowserSession, tab: HeadlessBrowserTab) => Promise<A>,
  ) => withAgentAccess(onTab(scope, target, action, run))

  const shape: BrowserPreviewAutomationServiceShape = {
    status: (scope, target) =>
      withAgentAccess(
        Effect.promise(() =>
          headlessBrowserStatus(findHeadlessBrowserTab(sessionOf(scope), target)),
        ),
      ),
    open: (scope, openInput) => withAgentAccess(openHeadlessBrowserTab(pool, scope, openInput)),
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
      guardedOnTab(scope, clickInput, 'click', (_session, tab) =>
        clickHeadlessBrowserPage(tab, clickInput),
      ),
    type: (scope, typeInput) =>
      guardedOnTab(scope, typeInput, 'type', (_session, tab) =>
        typeIntoHeadlessBrowserPage(tab, typeInput),
      ),
    press: (scope, pressInput) =>
      guardedOnTab(scope, pressInput, 'press', (_session, tab) =>
        pressHeadlessBrowserKey(tab, pressInput),
      ),
    scroll: (scope, scrollInput) =>
      guardedOnTab(scope, scrollInput, 'scroll', (_session, tab) =>
        scrollHeadlessBrowserPage(tab, scrollInput),
      ),
    evaluate: (scope, evaluateInput) =>
      guardedOnTab(scope, evaluateInput, 'evaluate', (session, tab) =>
        evaluateInHeadlessBrowserPage(session, tab, evaluateInput),
      ),
    waitFor: (scope, waitInput) =>
      guardedOnTab(scope, waitInput, 'wait-for', (_session, tab) =>
        waitForHeadlessBrowserPage(tab, waitInput),
      ),
    startRecording: () =>
      withAgentAccess(Effect.fail(new BrowserPreviewActionRefusedError(RECORDING_REFUSAL))),
    stopRecording: () =>
      withAgentAccess(Effect.fail(new BrowserPreviewActionRefusedError(RECORDING_REFUSAL))),
  }

  return {
    service: shape,
    close: pool.close,
  }
}
