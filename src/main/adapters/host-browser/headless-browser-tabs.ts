import type {
  BrowserPreviewAutomationActionEvent,
  BrowserPreviewAutomationConsoleEntry,
  BrowserPreviewAutomationNetworkEntry,
  BrowserPreviewAutomationStatus,
  BrowserPreviewAutomationTarget,
} from '@shared/types/browser-preview-automation'
import { BROWSER_PREVIEW_AUTOMATION_LIMITS } from '@shared/types/browser-preview-automation'
import type {
  BrowserPreviewAppearance,
  BrowserPreviewViewport,
} from '@shared/types/browser-preview-controls'
import type { BrowserContext, CDPSession, Page } from 'playwright-core'
import {
  BrowserPreviewActionRefusedError,
  type BrowserPreviewAutomationScope,
} from '../../ports/browser-preview-automation-service'

/** The page size of a tab that fills its panel; a headless tab has no panel to fill. */
export const HEADLESS_FILL_VIEWPORT = { width: 1_280, height: 800 } as const
/**
 * The most tabs a Session's headless browser keeps. A page that opens more pops them up, and the
 * oldest popups past this close; the agent's own tabs stay.
 */
export const HEADLESS_TABS_PER_SESSION = 8
const CONSOLE_TEXT_LENGTH = 2_000

export interface HeadlessBrowserTab {
  readonly id: string
  readonly page: Page
  /** A page the site opened, which closes first when the Session has too many tabs. */
  readonly popup: boolean
  /** The tab's CDP session, or the one being opened, which every caller meanwhile shares. */
  cdp: Promise<CDPSession> | null
  loading: boolean
  viewport: BrowserPreviewViewport
  appearance: BrowserPreviewAppearance
  readonly consoleEntries: BrowserPreviewAutomationConsoleEntry[]
  readonly networkEntries: BrowserPreviewAutomationNetworkEntry[]
  readonly actions: BrowserPreviewAutomationActionEvent[]
}

export interface HeadlessBrowserSession {
  readonly context: BrowserContext
  readonly tabs: Map<string, HeadlessBrowserTab>
  currentTabId: string | null
  /** Pages the agent asked for that have not opened yet: a page opened meanwhile may be one. */
  agentPagesOpening: number
}

function pushBounded<A>(entries: A[], entry: A, limit: number) {
  entries.push(entry)
  if (entries.length > limit) entries.splice(0, entries.length - limit)
}

function trackPage(tab: HeadlessBrowserTab) {
  const { page } = tab
  page.on('console', (message) => {
    pushBounded(
      tab.consoleEntries,
      {
        level: message.type(),
        text: message.text().slice(0, CONSOLE_TEXT_LENGTH),
        timestamp: new Date().toISOString(),
        source: message.location().url,
      },
      BROWSER_PREVIEW_AUTOMATION_LIMITS.CONSOLE_ENTRIES,
    )
  })
  page.on('pageerror', (error) => {
    pushBounded(
      tab.consoleEntries,
      {
        level: 'error',
        text: error.message.slice(0, CONSOLE_TEXT_LENGTH),
        timestamp: new Date().toISOString(),
      },
      BROWSER_PREVIEW_AUTOMATION_LIMITS.CONSOLE_ENTRIES,
    )
  })
  page.on('requestfinished', (request) => {
    void request.response().then(
      (response) =>
        pushBounded(
          tab.networkEntries,
          {
            url: request.url(),
            method: request.method(),
            status: response?.status() ?? null,
            failed: false,
            timestamp: new Date().toISOString(),
          },
          BROWSER_PREVIEW_AUTOMATION_LIMITS.NETWORK_ENTRIES,
        ),
      () => undefined,
    )
  })
  page.on('requestfailed', (request) => {
    pushBounded(
      tab.networkEntries,
      {
        url: request.url(),
        method: request.method(),
        status: null,
        failed: true,
        errorText: request.failure()?.errorText ?? 'failed',
        timestamp: new Date().toISOString(),
      },
      BROWSER_PREVIEW_AUTOMATION_LIMITS.NETWORK_ENTRIES,
    )
  })
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) tab.loading = true
  })
  page.on('load', () => {
    tab.loading = false
  })
}

function forgetHeadlessBrowserTab(session: HeadlessBrowserSession, id: string) {
  session.tabs.delete(id)
  if (session.currentTabId === id) session.currentTabId = [...session.tabs.keys()].at(-1) ?? null
}

/** Closes the oldest popups while the Session has more than its tabs. */
function closePopupsPastLimit(session: HeadlessBrowserSession) {
  for (const tab of [...session.tabs.values()]) {
    if (session.tabs.size <= HEADLESS_TABS_PER_SESSION) return
    if (!tab.popup) continue
    forgetHeadlessBrowserTab(session, tab.id)
    void tab.page.close().catch(() => undefined)
  }
}

/** Adds `page` to the Session's tabs, as the one a call without a tab id acts on. */
export function addHeadlessBrowserTab(
  session: HeadlessBrowserSession,
  page: Page,
  id: string,
  options: { readonly popup: boolean },
) {
  const tab: HeadlessBrowserTab = {
    id,
    page,
    popup: options.popup,
    cdp: null,
    loading: false,
    viewport: { mode: 'fill' },
    appearance: 'system',
    consoleEntries: [],
    networkEntries: [],
    actions: [],
  }
  trackPage(tab)
  page.on('close', () => forgetHeadlessBrowserTab(session, id))
  session.tabs.set(id, tab)
  session.currentTabId = id
  closePopupsPastLimit(session)
  return tab
}

export function findHeadlessBrowserTab(
  session: HeadlessBrowserSession | undefined,
  target: BrowserPreviewAutomationTarget,
) {
  if (session === undefined) return undefined
  const id = target.tabId ?? session.currentTabId
  return id === null ? undefined : session.tabs.get(id)
}

/** The tab a call acts on; a named tab becomes the current one, as in the desktop app. */
export function requireHeadlessBrowserTab(
  session: HeadlessBrowserSession | undefined,
  target: BrowserPreviewAutomationTarget,
) {
  const tab = findHeadlessBrowserTab(session, target)
  if (tab && session) {
    if (target.tabId !== undefined) session.currentTabId = tab.id
    return { session, tab }
  }
  throw new BrowserPreviewActionRefusedError(
    target.tabId
      ? `Browser preview "${target.tabId}" was not found for this session.`
      : 'This session does not have a current browser preview.',
  )
}

export async function headlessBrowserStatus(tab: HeadlessBrowserTab | undefined) {
  if (tab === undefined || tab.page.isClosed()) {
    return {
      available: false,
      visible: false,
      tabId: null,
      url: null,
      title: null,
      loading: false,
      viewport: null,
      appearance: null,
    } satisfies BrowserPreviewAutomationStatus
  }
  return {
    available: true,
    // Nobody sees a headless tab.
    visible: false,
    tabId: tab.id,
    url: tab.page.url(),
    title: await tab.page.title().catch(() => ''),
    loading: tab.loading,
    viewport: tab.viewport,
    appearance: tab.appearance,
  } satisfies BrowserPreviewAutomationStatus
}

/**
 * The tab's CDP session, opened on first use and kept for the page's life. Its Runtime domain is on,
 * as in the desktop browser's debugger: the agent's script is compiled before it runs, and
 * `Runtime.compileScript` answers only then. Callers that ask while it opens share the one being
 * opened, so a tab never has two; one that failed to open is opened again by the next caller.
 */
export function headlessBrowserCdp(session: HeadlessBrowserSession, tab: HeadlessBrowserTab) {
  tab.cdp ??= openHeadlessBrowserCdp(session, tab)
  return tab.cdp
}

async function openHeadlessBrowserCdp(session: HeadlessBrowserSession, tab: HeadlessBrowserTab) {
  try {
    const cdp = await session.context.newCDPSession(tab.page)
    try {
      await cdp.send('Runtime.enable')
    } catch (error) {
      // The next caller opens a session of its own, so this one is let go rather than kept open.
      await cdp.detach().catch(() => undefined)
      throw error
    }
    return cdp
  } catch (error) {
    tab.cdp = null
    throw error
  }
}

export function headlessBrowserSessionKey(scope: BrowserPreviewAutomationScope) {
  return String(scope.sessionId)
}
