import { sha256 } from '../../platform/hashing'
import { MS_PER_SECOND } from './github-api-status'

/** A quota GitHub counts separately: `core` for REST, `graphql`, `search`, `code_search`. */
export type GithubRateLimitResource = string

export interface GithubQuotaObservation {
  readonly resource: GithubRateLimitResource
  readonly limit: number
  readonly remaining: number
  /** Epoch milliseconds. */
  readonly resetAt: number
}

/** Why a request was held back before it was sent. */
export type GithubRateLimitHold =
  | { readonly kind: 'secondary'; readonly retryAt: number }
  | {
      readonly kind: 'primary'
      readonly resource: GithubRateLimitResource
      readonly retryAt: number
    }

/** A person's click spends the reserve; a poll does not. */
export type GithubRequestPriority = 'foreground' | 'background'

const FINGERPRINT_LENGTH = 16
/** A background read stops when less than this share of a quota is left. */
const DEFAULT_RESERVE_RATIO = 0.1
const MAX_WINDOWS_PER_KEY = 4
const MAX_TRACKED_KEYS = 256
/** The longest wait a host may ask for: a longer `retry-after` would hold the host for good. */
export const MAX_RETRY_AFTER_MS = 3_600_000

/** A stable, one-way name for a token, safe to keep in memory maps and logs. */
export function githubTokenFingerprint(token: string) {
  return sha256(token, 'hex').slice(0, FINGERPRINT_LENGTH)
}

function finiteNumber(text: string | null) {
  if (text === null || text.trim() === '') return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

/**
 * The quota a response reports in its `x-ratelimit-*` headers. `fallbackResource` names it when
 * the host leaves out `x-ratelimit-resource`. Null when the host sends no usable quota, as a GitHub
 * Enterprise Server with rate limits turned off does.
 */
export function quotaFromHeaders(headers: Headers, fallbackResource: GithubRateLimitResource) {
  const limit = finiteNumber(headers.get('x-ratelimit-limit'))
  const remaining = finiteNumber(headers.get('x-ratelimit-remaining'))
  const reset = finiteNumber(headers.get('x-ratelimit-reset'))
  if (limit === null || remaining === null || reset === null || limit <= 0 || remaining < 0) {
    return null
  }
  const resource = headers.get('x-ratelimit-resource')?.trim() || fallbackResource
  const observation: GithubQuotaObservation = {
    resource,
    limit,
    remaining,
    resetAt: reset * MS_PER_SECOND,
  }
  return observation
}

/** A time to come back, no later than `MAX_RETRY_AFTER_MS` from now. */
export function cappedRetryAt(retryAt: number, now: number) {
  return Math.min(retryAt, now + MAX_RETRY_AFTER_MS)
}

/**
 * When `retry-after` (seconds or an HTTP date) says to come back, as epoch milliseconds, and an
 * hour from now at the latest.
 */
export function retryAtFromRetryAfter(value: string | null, now: number) {
  if (value === null) return null
  const text = value.trim()
  if (/^\d+$/u.test(text)) {
    const retryAt = now + Number(text) * MS_PER_SECOND
    return Number.isFinite(retryAt) ? cappedRetryAt(retryAt, now) : null
  }
  const date = Date.parse(text)
  return Number.isFinite(date) ? cappedRetryAt(date, now) : null
}

/**
 * The remaining GitHub quota per (host, token fingerprint, resource), learned only from what
 * GitHub reports: a 304 or a request that never reached GitHub spends nothing, so local debits
 * would drift. Also holds the host-wide pause a secondary rate limit or `retry-after` asks for.
 */
export function createGithubRateLimitBudget(options: {
  readonly now: () => number
  readonly reserveRatio?: number
}) {
  const reserveRatio = options.reserveRatio ?? DEFAULT_RESERVE_RATIO
  const windows = new Map<string, GithubQuotaObservation[]>()
  const pauses = new Map<string, number>()
  const credentialKey = (host: string, fingerprint: string) => `${host}\0${fingerprint}`
  const quotaKey = (host: string, fingerprint: string, resource: string) =>
    `${host}\0${fingerprint}\0${resource}`

  function liveWindows(key: string) {
    const now = options.now()
    const live = (windows.get(key) ?? []).filter((window) => window.resetAt > now)
    if (live.length === 0) windows.delete(key)
    else windows.set(key, live)
    return live
  }

  /**
   * Records a quota report. GitHub can alternate between live reset windows for one token, so a
   * healthy window never hides an exhausted one, and a higher balance for the same window is a
   * late answer, not a refund.
   */
  function observe(host: string, fingerprint: string, observation: GithubQuotaObservation) {
    if (observation.resetAt <= options.now()) return
    const key = quotaKey(host, fingerprint, observation.resource)
    const live = liveWindows(key)
    const same = live.find((window) => window.resetAt === observation.resetAt)
    const merged: GithubQuotaObservation =
      same === undefined
        ? observation
        : { ...observation, remaining: Math.min(same.remaining, observation.remaining) }
    const next = [...live.filter((window) => window !== same), merged]
      .sort((left, right) => left.resetAt - right.resetAt)
      .slice(-MAX_WINDOWS_PER_KEY)
    windows.delete(key)
    windows.set(key, next)
    const oldest = windows.keys().next()
    if (windows.size > MAX_TRACKED_KEYS && !oldest.done) windows.delete(oldest.value)
  }

  /** Holds every request with this token to this host until `retryAt`. */
  function pause(host: string, fingerprint: string, retryAt: number) {
    const key = credentialKey(host, fingerprint)
    pauses.set(key, Math.max(retryAt, pauses.get(key) ?? 0))
    const oldest = pauses.keys().next()
    if (pauses.size > MAX_TRACKED_KEYS && !oldest.done) pauses.delete(oldest.value)
  }

  function pausedUntil(host: string, fingerprint: string) {
    const key = credentialKey(host, fingerprint)
    const until = pauses.get(key)
    if (until === undefined) return null
    if (until > options.now()) return until
    pauses.delete(key)
    return null
  }

  function quotaHold(
    host: string,
    fingerprint: string,
    resource: GithubRateLimitResource,
    priority: GithubRequestPriority,
  ) {
    let retryAt: number | null = null
    for (const window of liveWindows(quotaKey(host, fingerprint, resource))) {
      const floor = priority === 'background' ? window.limit * reserveRatio : 0
      if (window.remaining <= floor) retryAt = Math.max(retryAt ?? 0, window.resetAt)
    }
    if (retryAt === null) return null
    const hold: GithubRateLimitHold = { kind: 'primary', resource, retryAt }
    return hold
  }

  /** Why a request must not be sent now, or null when it may go. */
  function hold(
    host: string,
    fingerprint: string,
    resource: GithubRateLimitResource,
    priority: GithubRequestPriority,
  ) {
    const until = pausedUntil(host, fingerprint)
    if (until !== null) {
      const paused: GithubRateLimitHold = { kind: 'secondary', retryAt: until }
      return paused
    }
    return quotaHold(host, fingerprint, resource, priority)
  }

  /**
   * Whether a poll may read now: no pause, and every quota it may spend (all known ones when
   * `resource` is left out) above its reserve. A person's click is held only at zero.
   */
  function admitsBackgroundRead(
    host: string,
    fingerprint: string,
    resource?: GithubRateLimitResource,
  ) {
    if (pausedUntil(host, fingerprint) !== null) return false
    const prefix = `${host}\0${fingerprint}\0`
    const resources =
      resource === undefined
        ? [...windows.keys()]
            .filter((key) => key.startsWith(prefix))
            .map((key) => key.slice(prefix.length))
        : [resource]
    return resources.every((name) => quotaHold(host, fingerprint, name, 'background') === null)
  }

  return { observe, pause, hold, admitsBackgroundRead }
}

export type GithubRateLimitBudget = ReturnType<typeof createGithubRateLimitBudget>
