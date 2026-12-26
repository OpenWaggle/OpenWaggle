import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { GithubApiFetch } from '../../github-api/github-api-http'
import type { SourceCredential, SourceCredentialFor } from '../source-driver-context'

/* A recorded-reply TanStack Source server and the names its replies use. Every name is invented. */

export const TOKEN = 'tsp_0123456789abcdefghijklmnopqrstuvwxyz'
export const HOST = 'source.example.dev'
export const T0 = Date.parse('2027-01-01T00:00:00Z')
export const HEAD = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0'
export const BASE = 'b0b1b2b3b4b5b6b7b8b9b0b1b2b3b4b5b6b7b8b9'

export const REPOSITORY: SourceControlRepositoryIdentity = {
  // `tanstack-source` joins the provider ids in another change; the driver only echoes it.
  provider: 'github',
  host: HOST,
  owner: 'acme',
  repository: 'app',
}

export const TARGET: ChangeRequestTarget = { repository: REPOSITORY, number: 7 }

export interface RecordedRequest {
  readonly url: string
  readonly method: string
  readonly headers: Headers
  readonly body: string | null
  readonly signal: AbortSignal | null
}

export type FakeReply = (request: RecordedRequest) => Response | Promise<Response>

export function json(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...init.headers },
  })
}

/** A reply of `body` with `status`, as Source sends a refusal. */
export function refusal(status: number, error: string, headers: Record<string, string> = {}) {
  return () => json({ error }, { status, headers })
}

export function reply(body: unknown) {
  return () => json(body)
}

/**
 * A server where each request takes the next reply, and every request is kept. A request past
 * the last reply answers 599, which the test then sees as a server error.
 */
export function fakeSource(replies: FakeReply[]) {
  const requests: RecordedRequest[] = []
  const fetch: GithubApiFetch = async (url, init) => {
    const request: RecordedRequest = {
      url,
      method: init.method ?? 'GET',
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? init.body : null,
      signal: init.signal ?? null,
    }
    requests.push(request)
    const next = replies.shift()
    return next === undefined ? new Response('no reply recorded', { status: 599 }) : next(request)
  }
  return { fetch, requests }
}

/** A resolver handing over `TOKEN` as @mona from the src CLI, unless `credential` says otherwise. */
export function fakeCredentials(credential: Partial<Omit<SourceCredential, 'ok' | 'token'>> = {}) {
  const asked: Parameters<SourceCredentialFor>[0][] = []
  const credentialFor: SourceCredentialFor = async (input) => {
    asked.push(input)
    return { ok: true, token: TOKEN, account: 'mona', source: 'cli', ...credential }
  }
  return { credentialFor, asked }
}

/** The path and query of a recorded request, below `/api/v1`. */
export function pathOf(request: RecordedRequest | undefined) {
  const url = new URL(request?.url ?? 'https://invalid.example/')
  return `${url.pathname.replace(/^\/api\/v1/u, '')}${url.search}`
}

export function bodyOf(request: RecordedRequest | undefined) {
  const body: unknown = JSON.parse(request?.body ?? 'null')
  return body
}
