import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import type { VisualizationCheckAppearance } from '@shared/types/inline-visualization-check'
import type { Browser, Frame, Page } from 'playwright-core'
import { sleep, within } from './visualization-check-async'
import { type RequestWatch, routeRequests, watchRequests } from './visualization-check-requests'
import {
  CHECK_HEARTBEAT_MS,
  CHECK_LOAD_CAP_MS,
  CHECK_PAGE_ORIGIN,
  CHECK_UNRESPONSIVE_MS,
} from './visualization-check-host-page'
import { type CheckServedResponse, type CheckServedSite } from './visualization-check-routing'
import {
  pingVisualizationCheckHost,
  probeVisualizationBoxes,
  probeVisualizationReplacedElements,
  probeVisualizationText,
  readVisualizationCheckHost,
  readVisualizationHeight,
} from './visualization-check-page-functions'
import type { CheckHostSnapshot } from '../../inline-visualization-assets/check-host/check-host'
import { decodeCheckHostSnapshot } from './visualization-check-snapshot'

/** How long a render waits at each step. Tests shorten them; a check uses these. */
export interface VisualizationCheckTiming {
  /** Longest wait for the frame's ready message, past the host's own ten-second deadline. */
  readonly readyGraceMs: number
  /** No request in flight for this long counts as quiet. */
  readonly quietMs: number
  /** The longest to wait for quiet; a page that polls never is quiet. */
  readonly quietMaxMs: number
  /** A last pause after quiet, for what a library draws after it loads. */
  readonly settleMs: number
  /** Longest wait for the screenshot and for each other call into a page that may be hung. */
  readonly callMs: number
  readonly unresponsiveMs: number
  readonly heartbeatMs: number
  readonly loadCapMs?: number
}

const DEFAULT_QUIET_MS = 400

export const DEFAULT_VISUALIZATION_CHECK_TIMING = {
  readyGraceMs: 3_000,
  quietMs: DEFAULT_QUIET_MS,
  quietMaxMs: 4_000,
  settleMs: 700,
  callMs: 12_000,
  unresponsiveMs: CHECK_UNRESPONSIVE_MS,
  heartbeatMs: CHECK_HEARTBEAT_MS,
  loadCapMs: CHECK_LOAD_CAP_MS,
} as const satisfies VisualizationCheckTiming

const POLL_MS = 50
const VIEWPORT_HEIGHT = 800
/** A screenshot is cut here: a page that grows for ever must not make a huge image. */
export const MAX_SCREENSHOT_HEIGHT = 2_400
const MIN_SCREENSHOT_HEIGHT = 40

export interface RenderedVisualization {
  readonly width: number
  readonly appearance: VisualizationCheckAppearance
  readonly snapshot: CheckHostSnapshot | null
  /** What the frame's page shows, read when it was still running. */
  readonly probe: { readonly painted: boolean; readonly scrollHeight: number } | null
  readonly requestErrors: readonly InlineVisualizationFrameError[]
  readonly screenshotBase64?: string
}

export interface RenderInput {
  readonly browser: Browser
  readonly width: number
  readonly appearance: VisualizationCheckAppearance
  readonly contents: string
  readonly lucide: { readonly body: string; readonly digest: string }
  readonly timing: VisualizationCheckTiming
  readonly reachesLocalNetwork: (url: string) => Promise<boolean>
  /** Answers a request to the public web instead of the network; tests use it. */
  readonly answerPublicRequest?: (url: string) => CheckServedResponse | null
}

/** The page's snapshot; null when the page does not answer; `'missing'` before its script ran. */
function readSnapshotOnce(page: Page, callMs: number) {
  return within(callMs, page.evaluate(readVisualizationCheckHost)).then(decodeCheckHostSnapshot)
}

/** The page's snapshot, waiting through the moment before its script ran. */
async function readSnapshot(page: Page, callMs: number) {
  const deadline = Date.now() + callMs
  let snapshot = await readSnapshotOnce(page, callMs)
  while (snapshot === 'missing' && Date.now() < deadline) {
    await sleep(POLL_MS)
    snapshot = await readSnapshotOnce(page, callMs)
  }
  return snapshot === 'missing' ? null : snapshot
}

function frameOf(page: Page) {
  return page.frames().find((frame) => frame.parentFrame() === page.mainFrame()) ?? null
}

/** Polls the host page until the frame is ready or ended, or the load cap plus grace passes. */
async function waitForReadyOrEnd(page: Page, input: RenderInput) {
  const loadCapMs = input.timing.loadCapMs ?? CHECK_LOAD_CAP_MS
  const deadline = Date.now() + loadCapMs + input.timing.readyGraceMs
  while (Date.now() < deadline) {
    const snapshot = await readSnapshot(page, input.timing.callMs)
    if (snapshot === null) return null
    if (snapshot.ready || snapshot.endReason !== null) return snapshot
    await sleep(POLL_MS)
  }
  return readSnapshot(page, input.timing.callMs)
}

/** Waits for the frame's load event, then for requests to go quiet, then a last settle. */
async function waitForPageToSettle(
  page: Page,
  requests: RequestWatch,
  timing: VisualizationCheckTiming,
) {
  const frame = frameOf(page)
  if (frame !== null) {
    await within(timing.callMs, frame.waitForLoadState('load', { timeout: timing.callMs }))
  }
  const quietDeadline = Date.now() + timing.quietMaxMs
  while (Date.now() < quietDeadline) {
    const quiet = requests.inFlight === 0 && Date.now() - requests.lastActivityAt >= timing.quietMs
    if (quiet) break
    await sleep(POLL_MS)
  }
  await sleep(timing.settleMs)
}

/** Asks the frame for one heartbeat and waits for the answer or an end, as the host would. */
async function proveFrameAlive(page: Page, input: RenderInput) {
  const before = await readSnapshot(page, input.timing.callMs)
  if (before?.endReason !== null) return before
  await within(input.timing.callMs, page.evaluate(pingVisualizationCheckHost))
  const deadline = Date.now() + input.timing.unresponsiveMs + input.timing.readyGraceMs
  while (Date.now() < deadline) {
    const snapshot = await readSnapshot(page, input.timing.callMs)
    if (snapshot === null) return null
    if (snapshot.pingsAnswered > before.pingsAnswered || snapshot.endReason !== null) {
      return snapshot
    }
    await sleep(POLL_MS)
  }
  return readSnapshot(page, input.timing.callMs)
}

async function probePaint(frame: Frame | null, callMs: number) {
  if (frame === null) return null
  const scrollHeight = await within(callMs, frame.evaluate(readVisualizationHeight))
  if (scrollHeight === null) return null
  const probes = [
    probeVisualizationReplacedElements,
    probeVisualizationText,
    probeVisualizationBoxes,
  ]
  for (const probe of probes) {
    if ((await within(callMs, frame.evaluate(probe))) === true) {
      return { painted: true, scrollHeight }
    }
  }
  return { painted: false, scrollHeight }
}

async function takeScreenshot(page: Page, width: number, height: number, callMs: number) {
  const clipHeight = Math.min(
    MAX_SCREENSHOT_HEIGHT,
    Math.max(MIN_SCREENSHOT_HEIGHT, Math.ceil(height)),
  )
  const png = await within(
    callMs,
    page.screenshot({
      type: 'png',
      fullPage: true,
      clip: { x: 0, y: 0, width, height: clipHeight },
      timeout: callMs,
    }),
  )
  return png === null ? undefined : png.toString('base64')
}

/** What the render found out of the page it watched, once the page has settled. */
async function observe(page: Page, requests: RequestWatch, input: RenderInput) {
  const { timing } = input
  const ready = await waitForReadyOrEnd(page, input)
  const running = ready?.endReason === null
  if (running) await waitForPageToSettle(page, requests, timing)
  const proven = running ? await proveFrameAlive(page, input) : ready
  const probe = proven?.endReason === null ? await probePaint(frameOf(page), timing.callMs) : null
  return { snapshot: proven, probe }
}

/**
 * Renders the fragment once, at one width and appearance, in a browser context of its own: the
 * page holding the frame is served from fake origins by request routing, the frame gets the
 * transcript's document and content policy, and the page applies the host's frame rules. The
 * context closes afterwards whatever happened, hung page included.
 */
export async function renderVisualization(input: RenderInput, frameId: string) {
  const { browser, width, appearance, timing } = input
  const context = await browser.newContext({
    viewport: { width, height: VIEWPORT_HEIGHT },
    colorScheme: appearance,
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
    acceptDownloads: false,
    locale: 'en-US',
  })
  try {
    const page = await context.newPage()
    const site: CheckServedSite = {
      frameId,
      appearance,
      contents: input.contents,
      lucide: input.lucide,
      unresponsiveMs: timing.unresponsiveMs,
      heartbeatMs: timing.heartbeatMs,
      loadCapMs: timing.loadCapMs ?? CHECK_LOAD_CAP_MS,
    }
    const requests = watchRequests(page)
    const refusals = await routeRequests(context, input, site)
    await page.goto(`${CHECK_PAGE_ORIGIN}/`, { waitUntil: 'commit', timeout: timing.callMs })
    const { snapshot, probe } = await observe(page, requests, input)
    const height = snapshot?.height ?? probe?.scrollHeight ?? 0
    const screenshotBase64 =
      snapshot === null ? undefined : await takeScreenshot(page, width, height, timing.callMs)
    const rendered: RenderedVisualization = {
      width,
      appearance,
      snapshot,
      probe,
      requestErrors: [...refusals, ...requests.errors],
      ...(screenshotBase64 === undefined ? {} : { screenshotBase64 }),
    }
    return rendered
  } finally {
    await within(timing.callMs, context.close())
  }
}
