import { type GithubApiFetch, REDIRECT_STATUSES } from './github-api-http'
import { isSuccessStatus } from './github-api-status'

/*
 * One image of a description or a comment, fetched for the Pull requests page (ADR 0108). It goes
 * out through the client's own `fetch` with no credential, follows only redirects to an allowed
 * host, and stops reading at the cap. Never throws.
 */

export interface GithubMediaRequest {
  readonly url: string
  /** Whether an address, the first or one a redirect names, may be fetched. */
  readonly allows: (url: URL) => boolean
  readonly maxBytes: number
  readonly timeoutMs: number
}

export type GithubMediaOutcome =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | {
      readonly ok: false
      readonly reason: 'host-not-allowed' | 'too-large' | 'timeout' | 'fetch-failed'
    }

const MAX_MEDIA_REDIRECTS = 3

function refusal(reason: Extract<GithubMediaOutcome, { ok: false }>['reason']) {
  const outcome: GithubMediaOutcome = { ok: false, reason }
  return outcome
}

/** The whole body, or null once it passes `maxBytes`; read as a stream so memory stays bounded. */
async function cappedBody(response: Response, maxBytes: number) {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN)
  if (declared > maxBytes) {
    await response.body?.cancel()
    return null
  }
  const reader = response.body?.getReader()
  if (reader === undefined) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let length = 0
  let reading = true
  while (reading) {
    const { done, value } = await reader.read()
    reading = !done
    if (done) continue
    length += value.byteLength
    if (length > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** The next address a redirect names; the loop checks it as it checks the first. */
function redirectTarget(location: string | null, from: URL) {
  return location === null || !URL.canParse(location, from) ? null : new URL(location, from)
}

async function follow(fetch: GithubApiFetch, request: GithubMediaRequest, signal: AbortSignal) {
  let url = new URL(request.url)
  for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop++) {
    if (url.protocol !== 'https:' || !request.allows(url)) return refusal('host-not-allowed')
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: { accept: 'image/png, image/jpeg, image/gif, image/webp' },
      redirect: 'manual',
      credentials: 'omit',
      signal,
    })
    if (!REDIRECT_STATUSES.has(response.status)) {
      if (!isSuccessStatus(response.status)) {
        await response.body?.cancel()
        return refusal('fetch-failed')
      }
      const bytes = await cappedBody(response, request.maxBytes)
      return bytes === null ? refusal('too-large') : { ok: true as const, bytes }
    }
    await response.body?.cancel()
    const next = redirectTarget(response.headers.get('location'), url)
    if (next === null) return refusal('host-not-allowed')
    url = next
  }
  return refusal('fetch-failed')
}

/** Fetches one image under a deadline that covers the redirects, the headers and the body. */
export async function fetchGithubMedia(fetch: GithubApiFetch, request: GithubMediaRequest) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, request.timeoutMs)
  try {
    return await follow(fetch, request, controller.signal)
  } catch {
    return refusal(timedOut ? 'timeout' : 'fetch-failed')
  } finally {
    clearTimeout(timer)
  }
}
