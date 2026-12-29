import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Semaphore from 'effect/Semaphore'
import type { Browser, Page } from 'playwright-core'
import { BROWSER_PREVIEW_ACTION_STOPPED } from '@shared/types/browser-preview-automation'
import {
  BrowserPreviewAutomationNotices,
  type BrowserPreviewAutomationScope,
} from '../../ports/browser-preview-automation-service'
import { browserPreviewAutomationPrecondition } from '../browser-preview/browser-preview-automation-effects'
import {
  addHeadlessBrowserTab,
  HEADLESS_FILL_VIEWPORT,
  type HeadlessBrowserSession,
  type HeadlessBrowserTab,
  headlessBrowserSessionKey,
  requireHeadlessBrowserTab,
} from './headless-browser-tabs'
import type { HostBrowserInstallShape } from './host-browser-install'
import { acquireVisualizationBrowser } from './visualization-check-browser-lease'

/** A browser no Session used for this long closes, with its tabs, to give its memory back. */
export const HEADLESS_BROWSER_IDLE_CLOSE_MS = 10 * 60_000
const ACTION_EVENTS = 256

export interface HeadlessBrowserPoolInput {
  readonly install: HostBrowserInstallShape
  /** Fails when this host cannot run the browser at all; checked before anything downloads. */
  readonly canLaunch: Effect.Effect<void, Error>
  readonly launch: (executablePath: string) => Effect.Effect<Browser, Error>
  readonly idleCloseMs?: number
}

export function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function newTabId() {
  return `headless-${crypto.randomUUID()}`
}

function tabOf(session: HeadlessBrowserSession, page: Page) {
  return [...session.tabs.values()].find((tab) => tab.page === page)
}

/**
 * A new tab in the Session's context: the one the context's `page` listener registered for the
 * page, so the page has one tab and one set of console and network listeners.
 */
export async function openHeadlessBrowserTab(session: HeadlessBrowserSession) {
  session.agentPagesOpening += 1
  try {
    const page = await session.context.newPage()
    return (
      tabOf(session, page) ?? addHeadlessBrowserTab(session, page, newTabId(), { popup: false })
    )
  } finally {
    session.agentPagesOpening -= 1
  }
}

/**
 * Adds a running entry for `action` to the tab's timeline, bounded as the desktop's is; the
 * function it returns settles that entry.
 */
function recordHeadlessBrowserAction(tab: HeadlessBrowserTab, action: string) {
  const event = {
    id: crypto.randomUUID(),
    action,
    status: 'running' as const,
    startedAt: new Date().toISOString(),
  }
  tab.actions.push(event)
  if (tab.actions.length > ACTION_EVENTS) {
    tab.actions.splice(0, tab.actions.length - ACTION_EVENTS)
  }
  return (status: 'succeeded' | 'failed' | 'interrupted', error?: string) => {
    const index = tab.actions.findIndex((entry) => entry.id === event.id)
    if (index >= 0) {
      tab.actions[index] = {
        ...event,
        status,
        completedAt: new Date().toISOString(),
        ...(error === undefined ? {} : { error }),
      }
    }
  }
}

/**
 * Runs a page action on the tab, recorded in the tab's action timeline. Stop interrupts it: the
 * call ends at once, its entry says so, and `signal` aborts, which keeps the action from taking
 * its next step on the page (headless-browser-page-actions.ts).
 */
function runOnHeadlessBrowserTab<A>(
  sessionOf: () => HeadlessBrowserSession | undefined,
  touch: () => void,
  target: { readonly tabId?: string },
  action: string,
  run: (
    session: HeadlessBrowserSession,
    tab: HeadlessBrowserTab,
    signal: AbortSignal,
  ) => Promise<A>,
) {
  return Effect.gen(function* () {
    const found = yield* browserPreviewAutomationPrecondition(() =>
      requireHeadlessBrowserTab(sessionOf(), target),
    )
    touch()
    const settle = recordHeadlessBrowserAction(found.tab, action)
    return yield* Effect.tryPromise({
      try: (signal) => run(found.session, found.tab, signal),
      catch: toError,
    }).pipe(
      Effect.tap(() => Effect.sync(() => settle('succeeded'))),
      Effect.tapError((error) => Effect.sync(() => settle('failed', error.message))),
      Effect.onInterrupt(() =>
        Effect.sync(() => settle('interrupted', BROWSER_PREVIEW_ACTION_STOPPED)),
      ),
    )
  })
}

/**
 * The Host's one headless browser, launched on first use (downloading it first, ADR 0094) and
 * closed after it sits idle, with one browser context per Session so Sessions share no cookies.
 */
export function makeHeadlessBrowserPool(input: HeadlessBrowserPoolInput) {
  const sessions = new Map<string, HeadlessBrowserSession>()
  const launching = Semaphore.makeUnsafe(1)
  const idleCloseMs = input.idleCloseMs ?? HEADLESS_BROWSER_IDLE_CLOSE_MS
  let browser: Browser | null = null
  let idleTimer: ReturnType<typeof setTimeout> | null = null

  async function closeBrowser() {
    const closing = browser
    browser = null
    sessions.clear()
    if (closing) await closing.close().catch(() => undefined)
  }

  function touch() {
    if (idleTimer !== null) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => void closeBrowser(), idleCloseMs)
    idleTimer.unref?.()
  }

  /** Launches the browser unless another caller already did; one launch runs at a time. */
  const launchedBrowser = (executablePath: string) =>
    Semaphore.withPermit(launching)(
      Effect.gen(function* () {
        if (browser?.isConnected()) return browser
        const launched = yield* input.launch(executablePath)
        launched.on('disconnected', () => {
          if (browser === launched) {
            browser = null
            sessions.clear()
          }
        })
        browser = launched
        return launched
      }),
    )

  const runningBrowser = Effect.gen(function* () {
    if (browser?.isConnected()) return browser
    yield* input.canLaunch
    const notices = yield* Effect.serviceOption(BrowserPreviewAutomationNotices)
    // Each caller waits for the download on its own, outside the launch permit, so a Session
    // waiting for it does not hold back another Session's wait and notice.
    const executable = yield* input.install.executable((message) => {
      if (Option.isSome(notices)) notices.value.notify(message)
    })
    return yield* launchedBrowser(executable.executablePath)
  })

  const acquireWithoutWaiting = acquireVisualizationBrowser({
    running: () => browser,
    canLaunch: input.canLaunch,
    begin: input.install.begin,
    launch: launchedBrowser,
    touch,
  })

  const sessionFor = (scope: BrowserPreviewAutomationScope) =>
    Effect.gen(function* () {
      const key = headlessBrowserSessionKey(scope)
      const existing = sessions.get(key)
      if (existing) return existing
      const running = yield* runningBrowser
      const context = yield* Effect.tryPromise({
        try: () => running.newContext({ viewport: HEADLESS_FILL_VIEWPORT, acceptDownloads: false }),
        catch: toError,
      })
      // Another call for the Session made its context meanwhile: keep that one, close this one.
      const raced = sessions.get(key)
      if (raced) {
        yield* Effect.promise(() => context.close().catch(() => undefined))
        return raced
      }
      const session: HeadlessBrowserSession = {
        context,
        tabs: new Map(),
        currentTabId: null,
        agentPagesOpening: 0,
      }
      // Every page is one tab, whether the agent opened it or the site did (a popup).
      context.on('page', (page) => {
        if (tabOf(session, page)) return
        // A page nobody asked for is one the site opened, a popup.
        addHeadlessBrowserTab(session, page, newTabId(), { popup: session.agentPagesOpening === 0 })
      })
      sessions.set(key, session)
      return session
    })

  const onTab = <A>(
    scope: BrowserPreviewAutomationScope,
    target: { readonly tabId?: string },
    action: string,
    run: (
      session: HeadlessBrowserSession,
      tab: HeadlessBrowserTab,
      signal: AbortSignal,
    ) => Promise<A>,
  ) =>
    runOnHeadlessBrowserTab(
      () => sessions.get(headlessBrowserSessionKey(scope)),
      touch,
      target,
      action,
      run,
    )

  return {
    find: (scope: BrowserPreviewAutomationScope) => sessions.get(headlessBrowserSessionKey(scope)),
    sessionFor,
    acquireWithoutWaiting,
    touch,
    onTab,
    close: () =>
      Effect.promise(async () => {
        if (idleTimer !== null) clearTimeout(idleTimer)
        await closeBrowser()
      }),
  }
}
