import { type Browser, chromium, type Page } from '@playwright/test'

const CDP_POLL_MS = 20
/** The shell counts as visible once it has this many buttons and this much text (Track A). */
const SHELL_MINIMUM_BUTTONS = 5
const SHELL_MINIMUM_TEXT_LENGTH = 20
const RENDERER_URL_PREFIX = 'openwaggle://app'
/**
 * A runner that compiles this file with esbuild's keepNames (tsx did, before the scripts moved to
 * Bun) wraps named functions in `__name(...)`. Functions sent into the page carry those calls, so
 * the page defines the helper in case it is needed. Sent as its own source, it holds no named
 * function itself.
 */
function definePageNameHelper() {
  if (Reflect.get(globalThis, '__name') === undefined) {
    Reflect.set(globalThis, '__name', (target: unknown) => target)
  }
}
const LOCALHOST_CDP = 'http://127.0.0.1'

/** What the boot instrumentation watches for, besides the app shell itself. */
export interface BootConditions {
  /** Text that appears once the sidebar lists Sessions, such as a generated Session title. */
  readonly sessionListText: string | null
  /** Text shown while the chat surface still loads. */
  readonly loadingText: string
}

interface BootProbeConditions extends BootConditions {
  readonly shellMinimumButtons: number
  readonly shellMinimumTextLength: number
}

interface BootProbeState {
  readonly milestones: Record<string, number>
  lcp: number | null
  longTaskMs: number
}

export interface RendererBoot {
  readonly timeOrigin: number
  readonly instrumentedFromStart: boolean
  readonly milestones: Readonly<Record<string, number>>
  readonly firstContentfulPaint: number | null
  readonly largestContentfulPaint: number | null
  readonly domContentLoaded: number | null
  readonly longTaskMs: number
}

/**
 * Runs in the renderer before the app's scripts when the harness attached in time. It records,
 * on the renderer's clock, when the shell, the Session list and the chat surface first appear,
 * and the largest contentful paint. Checks run at most once per frame and stop when all are seen.
 */
function installBootProbe(conditions: BootProbeConditions) {
  if (Reflect.has(globalThis, '__owPerf')) return
  const state: BootProbeState = { milestones: {}, lcp: null, longTaskMs: 0 }
  Object.assign(globalThis, { __owPerf: state })
  const mark = (name: string) => {
    if (state.milestones[name] === undefined) state.milestones[name] = performance.now()
  }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) state.lcp = entry.startTime
    }).observe({ type: 'largest-contentful-paint', buffered: true })
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) state.longTaskMs += entry.duration
    }).observe({ type: 'longtask', buffered: true })
  } catch {
    // Observers are best effort; the milestones below do not depend on them.
  }
  let scheduled = false
  const wanted = [
    'shell',
    'composer',
    'chatReady',
    ...(conditions.sessionListText ? ['sessionList'] : []),
  ]
  // Each check reads the whole page's text, which costs the renderer a layout and more per frame
  // the DOM changes: left watching, it was part of every later measurement, such as streaming.
  const observer = new MutationObserver(() => {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(check)
  })
  function check() {
    scheduled = false
    // The DOM types `document.body` as always set; it is null until the parser reaches it.
    const body = document.querySelector('body')
    if (!body) return
    const text = body.innerText
    const shell =
      document.querySelectorAll('button').length > conditions.shellMinimumButtons &&
      text.length > conditions.shellMinimumTextLength
    if (shell) mark('shell')
    if (document.querySelector('[contenteditable]')) mark('composer')
    if (conditions.sessionListText && text.includes(conditions.sessionListText)) mark('sessionList')
    if (shell && !text.includes(conditions.loadingText)) mark('chatReady')
    if (wanted.every((name) => state.milestones[name] !== undefined)) observer.disconnect()
  }
  observer.observe(document, { subtree: true, childList: true, characterData: true })
}

async function waitForCdp(port: number, deadline: number) {
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${LOCALHOST_CDP}:${String(port)}/json/version`)
      if (response.ok) return
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, CDP_POLL_MS))
  }
  throw new Error(`No DevTools endpoint on port ${String(port)}.`)
}

function rendererPage(browser: Browser) {
  return browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((page) => page.url().startsWith(RENDERER_URL_PREFIX))
}

/**
 * Attaches to the app's DevTools port as early as it opens and installs the boot probe for the
 * renderer page, which is usually created after the harness attaches.
 */
export async function connectRenderer(port: number, timeoutMs: number, boot: BootConditions) {
  const deadline = Date.now() + timeoutMs
  const conditions: BootProbeConditions = {
    ...boot,
    shellMinimumButtons: SHELL_MINIMUM_BUTTONS,
    shellMinimumTextLength: SHELL_MINIMUM_TEXT_LENGTH,
  }
  await waitForCdp(port, deadline)
  const browser = await chromium.connectOverCDP(`${LOCALHOST_CDP}:${String(port)}`)
  for (const context of browser.contexts()) {
    await context.addInitScript(definePageNameHelper)
    await context.addInitScript(installBootProbe, conditions)
  }
  let page = rendererPage(browser)
  while (!page && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, CDP_POLL_MS))
    page = rendererPage(browser)
  }
  if (!page) throw new Error('The app never opened its renderer page.')
  await page.evaluate(definePageNameHelper)
  const instrumentedFromStart = await page.evaluate(() => '__owPerf' in globalThis)
  if (!instrumentedFromStart) await page.evaluate(installBootProbe, conditions)
  return { browser, page, instrumentedFromStart }
}

export async function waitForMilestones(page: Page, names: readonly string[], timeoutMs: number) {
  await page.waitForFunction(
    (wanted) => {
      const holder: object = globalThis
      const state: unknown = '__owPerf' in holder ? holder.__owPerf : null
      const milestones: unknown =
        typeof state === 'object' && state !== null && 'milestones' in state
          ? state.milestones
          : null
      return (
        typeof milestones === 'object' &&
        milestones !== null &&
        wanted.every((name) => Reflect.has(milestones, name))
      )
    },
    names,
    { timeout: timeoutMs, polling: CDP_POLL_MS },
  )
}

export async function readRendererBoot(page: Page, instrumentedFromStart: boolean) {
  const boot = await page.evaluate(() => {
    const holder: object = globalThis
    const probe: unknown = '__owPerf' in holder ? holder.__owPerf : null
    const isState = (value: unknown): value is BootProbeState =>
      typeof value === 'object' && value !== null && 'milestones' in value
    const state = isState(probe) ? probe : null
    const paint = performance.getEntriesByName('first-contentful-paint')[0]
    const navigation = performance.getEntriesByType('navigation')[0]
    return {
      timeOrigin: performance.timeOrigin,
      milestones: state?.milestones ?? {},
      firstContentfulPaint: paint ? paint.startTime : null,
      largestContentfulPaint: state?.lcp ?? null,
      domContentLoaded:
        navigation && 'domContentLoadedEventEnd' in navigation
          ? Number(navigation.domContentLoadedEventEnd)
          : null,
      longTaskMs: state?.longTaskMs ?? 0,
    }
  })
  const result: RendererBoot = { ...boot, instrumentedFromStart }
  return result
}
