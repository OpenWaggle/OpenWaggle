import { createGithubApiClient, type GithubApiClientOptions } from '../github-api-client'
import type { GithubApiFetch } from '../github-api-http'

/** One request the client sent, as the fake server saw it. */
export interface RecordedRequest {
  readonly url: string
  readonly method: string
  readonly headers: Headers
  readonly body: string | null
  readonly signal: AbortSignal | null
}

export type FakeReply = (request: RecordedRequest) => Response | Promise<Response>

export const TOKEN = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'
export const AUTH = { host: 'github.com', token: TOKEN }
export const T0 = Date.parse('2027-01-01T00:00:00Z')

export function json(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...init.headers },
  })
}

export function quotaHeaders(input: {
  resource: string
  limit: number
  remaining: number
  resetAt: number
}) {
  return {
    'x-ratelimit-resource': input.resource,
    'x-ratelimit-limit': String(input.limit),
    'x-ratelimit-remaining': String(input.remaining),
    'x-ratelimit-reset': String(Math.floor(input.resetAt / 1000)),
  }
}

/**
 * A recorded-reply server: each request takes the next reply from `replies`, and every request
 * is kept in `requests`. A request past the last reply fails the test with a 599.
 */
export function fakeGithub(
  replies: FakeReply[],
  options: Partial<Omit<GithubApiClientOptions, 'fetch'>> = {},
) {
  const requests: RecordedRequest[] = []
  const clock = { now: T0 }
  const fetch: GithubApiFetch = async (url, init) => {
    const request: RecordedRequest = {
      url,
      method: init.method ?? 'GET',
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? init.body : null,
      signal: init.signal ?? null,
    }
    requests.push(request)
    const reply = replies.shift()
    return reply === undefined ? new Response('no reply recorded', { status: 599 }) : reply(request)
  }
  const client = createGithubApiClient({ fetch, now: () => clock.now, ...options })
  return { client, requests, clock }
}

/** A reply that never comes, until the request's signal aborts it. */
export function hangingReply() {
  const reply: FakeReply = (request) =>
    new Promise<Response>((_resolve, reject) => {
      request.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      )
    })
  return reply
}
