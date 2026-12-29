import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import type { Page, Route } from 'playwright-core'
import {
  type CheckServedResponse,
  type CheckServedSite,
  serveCheckRequest,
} from './visualization-check-routing'

/** What the routing of a page's requests needs of a check. */
interface RoutedRequestsInput {
  readonly reachesLocalNetwork: (url: string) => Promise<boolean>
  /** Answers a request to the public web instead of the network; tests use it. */
  readonly answerPublicRequest?: (url: string) => CheckServedResponse | null
}

/** What the page's own requests tell the check: how many are in flight, and which failed. */
export type RequestWatch = ReturnType<typeof watchRequests>

function isRefusableProtocol(protocol: string) {
  return ['http:', 'https:', 'ws:', 'wss:'].includes(protocol)
}

function fulfilled(response: CheckServedResponse) {
  return { status: response.status, headers: { ...response.headers }, body: response.body }
}

const HTTP_ERROR_STATUS = 400
const FETCH_LIKE_RESOURCES = new Set(['fetch', 'xhr', 'font', 'media', 'eventsource', 'websocket'])

function requestFailureOf(url: string, reason: string) {
  return {
    kind: 'load-failed',
    phase: 'load',
    errorType: 'unknown',
    message: `Failed to fetch: ${url} (${reason})`,
    url,
  } satisfies InlineVisualizationFrameError
}

/** What the page's own requests tell the check: how many are in flight, and which failed. */
export function watchRequests(page: Page) {
  const errors: InlineVisualizationFrameError[] = []
  const state = { inFlight: 0, lastActivityAt: Date.now(), errors }
  const touch = () => {
    state.lastActivityAt = Date.now()
  }
  page.on('request', () => {
    state.inFlight += 1
    touch()
  })
  page.on('requestfinished', () => {
    state.inFlight = Math.max(0, state.inFlight - 1)
    touch()
  })
  page.on('requestfailed', (request) => {
    state.inFlight = Math.max(0, state.inFlight - 1)
    touch()
    const reason = request.failure()?.errorText ?? 'failed'
    // A request the check refused itself is already an error of its own.
    if (FETCH_LIKE_RESOURCES.has(request.resourceType()) && !reason.includes('BLOCKED_BY_CLIENT')) {
      state.errors.push(requestFailureOf(request.url(), reason))
    }
  })
  page.on('response', (response) => {
    const type = response.request().resourceType()
    if (response.status() >= HTTP_ERROR_STATUS && FETCH_LIKE_RESOURCES.has(type)) {
      state.errors.push(requestFailureOf(response.url(), `HTTP ${String(response.status())}`))
    }
  })
  return state
}

export async function routeRequests(page: Page, input: RoutedRequestsInput, site: CheckServedSite) {
  const refusals: InlineVisualizationFrameError[] = []
  await page.route('**/*', async (route: Route) => {
    const url = route.request().url()
    try {
      const served = serveCheckRequest(site, url)
      if (served !== null) {
        await route.fulfill(fulfilled(served))
        return
      }
      if (!isRefusableProtocol(new URL(url).protocol)) {
        await route.abort('blockedbyclient')
        return
      }
      if (await input.reachesLocalNetwork(url)) {
        refusals.push({
          kind: 'request-refused',
          phase: 'load',
          errorType: 'unknown',
          message: `Refused: ${url} is on this computer or its local network`,
          url,
        })
        await route.abort('blockedbyclient')
        return
      }
      const answer = input.answerPublicRequest?.(url) ?? null
      if (answer === null) await route.continue()
      else await route.fulfill(fulfilled(answer))
    } catch {
      // The page was closed while the request was answered; nothing is waiting for it.
    }
  })
  return refusals
}
