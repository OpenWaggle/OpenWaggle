import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import type { APIResponse, BrowserContext, Route } from 'playwright-core'
import type { CheckServedResponse } from './visualization-check-routing'

/** What the routing of a page's requests needs of a check. */
export interface RoutedRequestsInput {
  readonly reachesLocalNetwork: (url: string) => Promise<boolean>
  /** Answers a request to the public web instead of the network; tests use it. */
  readonly answerPublicRequest?: (url: string) => CheckServedResponse | null
}

const MAX_REDIRECTS = 20
const HTTP_MOVED_PERMANENTLY = 301
const HTTP_FOUND = 302
const HTTP_SEE_OTHER = 303
const HTTP_TEMPORARY_REDIRECT = 307
const HTTP_PERMANENT_REDIRECT = 308
const REDIRECT_STATUSES = new Set([
  HTTP_MOVED_PERMANENTLY,
  HTTP_FOUND,
  HTTP_SEE_OTHER,
  HTTP_TEMPORARY_REDIRECT,
  HTTP_PERMANENT_REDIRECT,
])
const POST_TO_GET_STATUSES = new Set([HTTP_MOVED_PERMANENTLY, HTTP_FOUND])

export function fulfilledCheckResponse(response: CheckServedResponse) {
  return { status: response.status, headers: { ...response.headers }, body: response.body }
}

export function parseRequestUrl(url: string, base?: string) {
  try {
    return base === undefined ? new URL(url) : new URL(url, base)
  } catch {
    return null
  }
}

export function refusalErrorOf(url: string, message: string) {
  return {
    kind: 'request-refused',
    phase: 'load',
    errorType: 'unknown',
    message,
    url,
  } satisfies InlineVisualizationFrameError
}

export function localNetworkRefusalOf(url: string) {
  return refusalErrorOf(url, `Refused: ${url} is on this computer or its local network`)
}

export function schemeRefusalOf(url: string, protocol: string, expected: 'https:' | 'wss:') {
  return refusalErrorOf(url, `Refused: ${url} uses ${protocol}, not ${expected}`)
}

function locationHeaderOf(headers: Readonly<Record<string, string>>) {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'location') return value
  }
  return null
}

function redirectHeaders(
  headers: Readonly<Record<string, string>>,
  fromOrigin: string,
  toOrigin: string,
  stripBody: boolean,
) {
  const next: Record<string, string> = {}
  const crossOrigin = fromOrigin !== toOrigin
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase()
    if (lower === 'host' || lower === 'content-length') continue
    if (stripBody && (lower === 'content-type' || lower === 'content-encoding')) continue
    if (crossOrigin && (lower === 'authorization' || lower === 'cookie')) continue
    next[key] = value
  }
  return next
}

type HopOutcome =
  | { readonly kind: 'stub'; readonly response: CheckServedResponse }
  | { readonly kind: 'live'; readonly response: APIResponse }
  | { readonly kind: 'network-error' }

interface HopRequestState {
  url: string
  method: string
  headers: Readonly<Record<string, string>>
  postData?: Buffer
}

async function fetchHop(
  context: BrowserContext,
  route: Route,
  hop: number,
  request: HopRequestState,
  input: RoutedRequestsInput,
) {
  const answer = input.answerPublicRequest?.(request.url) ?? null
  if (answer !== null) return { kind: 'stub', response: answer } satisfies HopOutcome
  try {
    const response =
      hop === 0
        ? await route.fetch({ maxRedirects: 0 })
        : await context.request.fetch(request.url, {
            method: request.method,
            headers: { ...request.headers },
            maxRedirects: 0,
            ...(request.postData === undefined ? {} : { data: request.postData }),
          })
    return { kind: 'live', response } satisfies HopOutcome
  } catch {
    return { kind: 'network-error' } satisfies HopOutcome
  }
}

async function resolveRedirectHop(
  location: string,
  status: number,
  state: HopRequestState,
  input: RoutedRequestsInput,
  refusals: InlineVisualizationFrameError[],
) {
  const target = parseRequestUrl(location, state.url)
  if (target === null) return null
  if (await input.reachesLocalNetwork(target.href)) {
    refusals.push(localNetworkRefusalOf(target.href))
    return null
  }
  if (target.protocol !== 'https:') {
    refusals.push(schemeRefusalOf(target.href, target.protocol, 'https:'))
    return null
  }
  const upperMethod = state.method.toUpperCase()
  const dropBody =
    (POST_TO_GET_STATUSES.has(status) && upperMethod === 'POST') ||
    (status === HTTP_SEE_OTHER && upperMethod !== 'GET' && upperMethod !== 'HEAD')
  const fromOrigin = parseRequestUrl(state.url)?.origin ?? ''
  const next: HopRequestState = {
    url: target.href,
    method: dropBody ? 'GET' : state.method,
    headers: redirectHeaders(state.headers, fromOrigin, target.origin, dropBody),
    ...(dropBody || state.postData === undefined ? {} : { postData: state.postData }),
  }
  return next
}

/**
 * Fetches an allowed public HTTPS request hop-by-hop with `maxRedirects: 0`, checking every
 * `3xx` `Location` target against `reachesLocalNetwork` and scheme policy before following it.
 */
export async function followCheckedRequest(
  context: BrowserContext,
  route: Route,
  input: RoutedRequestsInput,
  refusals: InlineVisualizationFrameError[],
) {
  const initialPostData = route.request().postDataBuffer()
  let state: HopRequestState = {
    url: route.request().url(),
    method: route.request().method(),
    headers: route.request().headers(),
    ...(initialPostData === null ? {} : { postData: initialPostData }),
  }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const outcome = await fetchHop(context, route, hop, state, input)
    if (outcome.kind === 'network-error') {
      await route.abort('failed')
      return
    }
    const status = outcome.kind === 'stub' ? outcome.response.status : outcome.response.status()
    const headers = outcome.kind === 'stub' ? outcome.response.headers : outcome.response.headers()
    const location = locationHeaderOf(headers)
    if (!REDIRECT_STATUSES.has(status) || location === null || location.trim() === '') {
      if (outcome.kind === 'stub') await route.fulfill(fulfilledCheckResponse(outcome.response))
      else await route.fulfill({ response: outcome.response })
      return
    }
    if (outcome.kind === 'live') await outcome.response.dispose().catch(() => undefined)
    if (hop === MAX_REDIRECTS) {
      await route.abort('failed')
      return
    }
    const next = await resolveRedirectHop(location, status, state, input, refusals)
    if (next === null) {
      await route.abort('blockedbyclient')
      return
    }
    state = next
  }
}
