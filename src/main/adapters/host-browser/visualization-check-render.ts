import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import type { VisualizationCheckAppearance } from '@shared/types/inline-visualization-check'
import type { Browser, BrowserContext, Frame, Page } from 'playwright-core'
import type { HostnameResolver } from '../../platform/dns-lookup'
import { sleep, within } from './visualization-check-async'
import { startVisualizationCheckProxy } from './visualization-check-proxy'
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
  readonly resolveHost?: HostnameResolver
  readonly signal?: AbortSignal
  /** Answers a request to the public web instead of the network; tests use it. */
  readonly answerPublicRequest?: (url: string) => CheckServedResponse | null
}

/** The page's snapshot; null when the page does not answer; `'missing'` before its script ran. */
function readSnapshotOnce(page: Page, callMs: number, signal?: AbortSignal) {
  return within(callMs, page.evaluate(readVisualizationCheckHost), signal).then(
    decodeCheckHostSnapshot,
  )
}

/** The page's snapshot, waiting through the moment before its script ran. */
async function readSnapshot(page: Page, callMs: number, signal?: AbortSignal) {
  const deadline = Date.now() + callMs
  let snapshot = await readSnapshotOnce(page, callMs, signal)
  while (snapshot === 'missing' && !signal?.aborted && Date.now() < deadline) {
    await sleep(POLL_MS, signal)
    snapshot = await readSnapshotOnce(page, callMs, signal)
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
  while (!input.signal?.aborted && Date.now() < deadline) {
    const snapshot = await readSnapshot(page, input.timing.callMs, input.signal)
    if (snapshot === null) return null
    if (snapshot.ready || snapshot.endReason !== null) return snapshot
    await sleep(POLL_MS, input.signal)
  }
  if (input.signal?.aborted) return null
  return readSnapshot(page, input.timing.callMs, input.signal)
}

/** Waits for the frame's load event, then for requests to go quiet, then a last settle. */
async function waitForPageToSettle(
  page: Page,
  requests: RequestWatch,
  timing: VisualizationCheckTiming,
  signal?: AbortSignal,
) {
  if (signal?.aborted) return
  const frame = frameOf(page)
  if (frame !== null) {
    await within(timing.callMs, frame.waitForLoadState('load', { timeout: timing.callMs }), signal)
  }
  const quietDeadline = Date.now() + timing.quietMaxMs
  while (!signal?.aborted && Date.now() < quietDeadline) {
    const quiet = requests.inFlight === 0 && Date.now() - requests.lastActivityAt >= timing.quietMs
    if (quiet) break
    await sleep(POLL_MS, signal)
  }
  await sleep(timing.settleMs, signal)
}

/** Asks the frame for one heartbeat and waits for the answer or an end, as the host would. */
async function proveFrameAlive(page: Page, input: RenderInput) {
  if (input.signal?.aborted) return null
  const before = await readSnapshot(page, input.timing.callMs, input.signal)
  if (before?.endReason !== null) return before
  await within(input.timing.callMs, page.evaluate(pingVisualizationCheckHost), input.signal)
  const deadline = Date.now() + input.timing.unresponsiveMs + input.timing.readyGraceMs
  while (!input.signal?.aborted && Date.now() < deadline) {
    const snapshot = await readSnapshot(page, input.timing.callMs, input.signal)
    if (snapshot === null) return null
    if (snapshot.pingsAnswered > before.pingsAnswered || snapshot.endReason !== null) {
      return snapshot
    }
    await sleep(POLL_MS, input.signal)
  }
  if (input.signal?.aborted) return null
  return readSnapshot(page, input.timing.callMs, input.signal)
}

async function probePaint(frame: Frame | null, callMs: number, signal?: AbortSignal) {
  if (frame === null || signal?.aborted) return null
  const scrollHeight = await within(callMs, frame.evaluate(readVisualizationHeight), signal)
  if (scrollHeight === null) return null
  const probes = [
    probeVisualizationReplacedElements,
    probeVisualizationText,
    probeVisualizationBoxes,
  ]
  for (const probe of probes) {
    if (signal?.aborted) return null
    if ((await within(callMs, frame.evaluate(probe), signal)) === true) {
      return { painted: true, scrollHeight }
    }
  }
  return { painted: false, scrollHeight }
}

async function takeScreenshot(
  page: Page,
  width: number,
  height: number,
  callMs: number,
  signal?: AbortSignal,
) {
  if (signal?.aborted) return undefined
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
    signal,
  )
  return png === null ? undefined : png.toString('base64')
}

/** What the render found out of the page it watched, once the page has settled. */
async function observe(page: Page, requests: RequestWatch, input: RenderInput) {
  const { timing, signal } = input
  const ready = await waitForReadyOrEnd(page, input)
  const running = !signal?.aborted && ready?.endReason === null
  if (running) await waitForPageToSettle(page, requests, timing, signal)
  const proven = running && !signal?.aborted ? await proveFrameAlive(page, input) : ready
  const probe =
    !signal?.aborted && proven?.endReason === null
      ? await probePaint(frameOf(page), timing.callMs, signal)
      : null
  return { snapshot: proven, probe }
}

function abortedRender(width: number, appearance: VisualizationCheckAppearance) {
  const rendered: RenderedVisualization = {
    width,
    appearance,
    snapshot: null,
    probe: null,
    requestErrors: [],
  }
  return rendered
}

async function renderInContext(
  context: BrowserContext,
  input: RenderInput,
  frameId: string,
  proxyRefusals: readonly InlineVisualizationFrameError[],
) {
  const { width, appearance, timing, signal } = input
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
    snapshot === null || signal?.aborted
      ? undefined
      : await takeScreenshot(page, width, height, timing.callMs, signal)
  const rendered: RenderedVisualization = {
    width,
    appearance,
    snapshot,
    probe,
    requestErrors: [...refusals, ...proxyRefusals, ...requests.errors],
    ...(screenshotBase64 === undefined ? {} : { screenshotBase64 }),
  }
  return rendered
}

/**
 * Renders the fragment once, at one width and appearance, in a browser context of its own: the
 * page holding the frame is served from fake origins by request routing, the frame gets the
 * transcript's document and content policy, a per-context loopback proxy enforces network rules at
 * the TCP layer across all targets and redirects, and the page applies the host's frame rules. The
 * context and proxy close afterwards whatever happened, hung page or abort included.
 */
export async function renderVisualization(input: RenderInput, frameId: string) {
  const { browser, width, appearance, timing, signal } = input
  const proxyRefusals: InlineVisualizationFrameError[] = []
  const proxy = await startVisualizationCheckProxy({
    ...(input.resolveHost === undefined ? {} : { resolveHost: input.resolveHost }),
    onRefused: (error) => proxyRefusals.push(error),
  })
  let context: BrowserContext | null = null
  const onAbort = () => {
    const active = context
    if (active !== null) void active.close().catch(() => undefined)
    void proxy.close().catch(() => undefined)
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    if (signal?.aborted) return abortedRender(width, appearance)
    context = await browser.newContext({
      viewport: { width, height: VIEWPORT_HEIGHT },
      colorScheme: appearance,
      deviceScaleFactor: 1,
      serviceWorkers: 'block',
      acceptDownloads: false,
      locale: 'en-US',
      proxy: {
        server: proxy.serverUrl,
        username: proxy.username,
        password: proxy.password,
        bypass: '<-loopback>',
      },
    })
    if (signal?.aborted) return abortedRender(width, appearance)
    return await renderInContext(context, input, frameId, proxyRefusals)
  } finally {
    signal?.removeEventListener('abort', onAbort)
    if (context !== null) await within(timing.callMs, context.close())
    await proxy.close()
  }
}
