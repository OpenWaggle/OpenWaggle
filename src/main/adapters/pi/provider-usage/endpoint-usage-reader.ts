import { TIME_UNIT } from '@shared/constants/time'
import type {
  ProviderUsageProblem,
  ProviderUsageReadOptions,
  ProviderUsageReport,
  ProviderUsageWindow,
} from '@shared/types/provider-usage'
import type { ProviderUsageReader } from '../../../ports/provider-usage-service'
import { providerRateLimitWaitMs } from '../provider-rate-limit/rate-limit-headers'

const UNAUTHORIZED = 401
const FORBIDDEN = 403
const TOO_MANY_REQUESTS = 429

/** A usage request's deadline, beside the caller's own signal. */
export const USAGE_REQUEST_TIMEOUT_MS = TIME_UNIT.FIFTEEN_SECONDS_MS
/** A read the Summary asks for by itself reuses a read this recent instead of asking again. */
export const USAGE_REREAD_AFTER_MS = TIME_UNIT.ONE_MINUTE_MS
/** Refresh reads again, but never twice within this, whatever the person presses. */
export const USAGE_REFRESH_FLOOR_MS = TIME_UNIT.TEN_SECONDS_MS

/** The most credentials whose cooldown the Host keeps; the oldest goes first. */
const MAX_COOLDOWNS = 64

export interface UsageCooldownPolicy {
  /** The wait when the provider's 429 names none. */
  readonly fallbackMs: number
  /** The longest wait kept, whatever the provider asks. */
  readonly maxMs: number
}

/** Claude's usage endpoint limits hard; Anthropic's own CLI waits minutes after a 429 there. */
export const CLAUDE_USAGE_COOLDOWN: UsageCooldownPolicy = {
  fallbackMs: TIME_UNIT.FIVE_MINUTES_MS,
  maxMs: TIME_UNIT.MINUTES_PER_HOUR * TIME_UNIT.ONE_MINUTE_MS,
}

export const DEFAULT_USAGE_COOLDOWN: UsageCooldownPolicy = {
  fallbackMs: TIME_UNIT.ONE_MINUTE_MS,
  maxMs: TIME_UNIT.MINUTES_PER_HOUR * TIME_UNIT.ONE_MINUTE_MS,
}

/**
 * One cooldown per credential after its usage endpoint answered 429 (ADR 0091): until it ends,
 * no read sends that credential to the provider again, whether the Summary polls or the person
 * presses Refresh. Keyed by the credential's fingerprint, so a new sign-in is not held back.
 */
export function createUsageCooldowns() {
  const until = new Map<string, number>()

  return {
    /** When the credential may be sent again, if it is cooling down now. */
    active(fingerprint: string, now: number) {
      const end = until.get(fingerprint)
      if (end !== undefined && end > now) return end
      until.delete(fingerprint)
      return undefined
    },
    /** Starts the credential's cooldown from a 429's headers; answers when it ends. */
    start(
      fingerprint: string,
      headers: Readonly<Record<string, string>>,
      policy: UsageCooldownPolicy,
      now: number,
    ) {
      const asked = providerRateLimitWaitMs({ status: TOO_MANY_REQUESTS, headers, now })
      // A 429 that asks for no wait still holds the credential as long as Refresh's floor.
      const wait = Math.max(asked ?? policy.fallbackMs, USAGE_REFRESH_FLOOR_MS)
      const end = now + Math.min(wait, policy.maxMs)
      until.delete(fingerprint)
      until.set(fingerprint, end)
      if (until.size > MAX_COOLDOWNS) {
        const oldest = until.keys().next()
        if (!oldest.done) until.delete(oldest.value)
      }
      return end
    },
  }
}

export type UsageCooldowns = ReturnType<typeof createUsageCooldowns>

export type UsageFetch = (url: string, init: RequestInit) => Promise<Response>

export interface EndpointUsageCredential {
  /** The credential's identity, for the cooldown and the kept rows (never the secret). */
  readonly fingerprint: string
  /** When the stored sign-in expires; past it, nothing is sent. */
  readonly expires?: number
}

export interface UsageAnswer {
  readonly planName: string | null
  readonly windows: readonly ProviderUsageWindow[]
}

export interface EndpointUsageSpec<Credential extends EndpointUsageCredential> {
  readonly providerId: string
  readonly providerName: string
  /** The credential to read with, or why there is none. Read again on every read. */
  readonly credential: () => Credential | { readonly problem: ProviderUsageProblem }
  /** The usage request: a GET with the credential as a bearer, refusing redirects. */
  readonly request: (credential: Credential, signal: AbortSignal) => Promise<Response>
  /** The answer's usage, or undefined when it carries none the Host can read. */
  readonly parse: (body: unknown, credential: Credential) => UsageAnswer | undefined
  /** What a 401 means, from its body; an expired sign-in unless this says otherwise. */
  readonly unauthorized?: (body: unknown) => ProviderUsageProblem
  readonly cooldown: UsageCooldownPolicy
}

export interface EndpointUsageDependencies {
  readonly cooldowns: UsageCooldowns
  readonly now: () => number
}

/**
 * A GET that never follows a redirect: the bearer belongs to the endpoint's own origin, and a
 * redirect could hand it to another. `signal` carries the read's deadline.
 */
export function bearerGet(
  fetch: UsageFetch,
  url: string,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
) {
  return fetch(url, {
    method: 'GET',
    redirect: 'error',
    headers: { Accept: 'application/json', ...headers },
    signal,
  })
}

type Outcome =
  | { readonly kind: 'read'; readonly answer: UsageAnswer }
  | { readonly kind: 'problem'; readonly problem: ProviderUsageProblem }

async function bodyOf(response: Response) {
  try {
    const body: unknown = await response.json()
    return body
  } catch {
    return undefined
  }
}

function headersOf(response: Response) {
  return Object.fromEntries(response.headers.entries())
}

/** Transient problems keep the last rows read with the same credential; the rest show none. */
function keepsLastRows(problem: ProviderUsageProblem) {
  return problem.kind === 'rate-limited' || problem.kind === 'unavailable'
}

/**
 * The provider refused this credential (a 401 or 403). Sending it again would be refused the
 * same way, so the refusal stands until Pi stores another credential, which has another
 * fingerprint: a sign-in Pi renews, or a key the person replaces.
 */
function refusedCredential(report: ProviderUsageReport) {
  const kind = report.problem?.kind
  return kind === 'sign-in-expired' || kind === 'not-allowed'
}

interface KeptRead {
  readonly fingerprint: string
  readonly at: number
  readonly report: ProviderUsageReport
}

/**
 * One provider's usage endpoint as a reader (ADR 0091). It reads the stored credential on every
 * read and never renews it: an expired sign-in is reported and nothing is sent. A 429 starts the
 * credential's cooldown, during which nothing is sent with it, and a credential the provider
 * refused is not sent again until Pi stores another. Reads of one credential share the
 * request in flight, a read the Summary asks for by itself reuses one from the last minute, and
 * a transient failure keeps the last rows read with that credential, marked with the problem.
 */
export function createEndpointUsageReader<Credential extends EndpointUsageCredential>(
  spec: EndpointUsageSpec<Credential>,
  dependencies: EndpointUsageDependencies,
) {
  let lastGood: KeptRead | undefined
  let lastAttempt: KeptRead | undefined
  let inFlight:
    | { readonly fingerprint: string; readonly report: Promise<ProviderUsageReport> }
    | undefined

  function report(input: {
    readonly fingerprint?: string
    readonly problem?: ProviderUsageProblem
    readonly answer?: UsageAnswer
    readonly at?: number
  }) {
    const good = lastGood
    const kept =
      input.problem &&
      keepsLastRows(input.problem) &&
      good !== undefined &&
      good.fingerprint === input.fingerprint
        ? good.report
        : undefined
    const answer = input.answer ?? kept
    const next: ProviderUsageReport = {
      providerId: spec.providerId,
      providerName: spec.providerName,
      planName: answer?.planName ?? null,
      source: 'usage-endpoint',
      windows: answer?.windows ?? [],
      updatedAt: input.answer ? (input.at ?? null) : (kept?.updatedAt ?? null),
      ...(input.problem ? { problem: input.problem } : {}),
    }
    return next
  }

  async function ask(credential: Credential) {
    const failed = (problem: ProviderUsageProblem) => {
      const outcome: Outcome = { kind: 'problem', problem }
      return outcome
    }
    let response: Response
    try {
      response = await spec.request(credential, AbortSignal.timeout(USAGE_REQUEST_TIMEOUT_MS))
    } catch {
      return failed({ kind: 'unavailable' })
    }
    if (response.status === TOO_MANY_REQUESTS) {
      const now = dependencies.now()
      const retryAt = dependencies.cooldowns.start(
        credential.fingerprint,
        headersOf(response),
        spec.cooldown,
        now,
      )
      return failed({ kind: 'rate-limited', retryAt })
    }
    if (response.status === UNAUTHORIZED) {
      return failed(spec.unauthorized?.(await bodyOf(response)) ?? { kind: 'sign-in-expired' })
    }
    if (response.status === FORBIDDEN) return failed({ kind: 'not-allowed' })
    if (!response.ok) return failed({ kind: 'unavailable' })
    const answer = spec.parse(await bodyOf(response), credential)
    const outcome: Outcome = answer
      ? { kind: 'read', answer }
      : { kind: 'problem', problem: { kind: 'unavailable' } }
    return outcome
  }

  async function readFresh(credential: Credential) {
    const outcome = await ask(credential)
    const at = dependencies.now()
    const fingerprint = credential.fingerprint
    const next =
      outcome.kind === 'read'
        ? report({ fingerprint, answer: outcome.answer, at })
        : report({ fingerprint, problem: outcome.problem })
    if (outcome.kind === 'read') lastGood = { fingerprint, at, report: next }
    lastAttempt = { fingerprint, at, report: next }
    return next
  }

  async function read(options: ProviderUsageReadOptions) {
    const credential = spec.credential()
    if ('problem' in credential) return report({ problem: credential.problem })
    const { fingerprint } = credential
    const now = dependencies.now()
    if (credential.expires !== undefined && credential.expires <= now) {
      return report({ fingerprint, problem: { kind: 'sign-in-expired' } })
    }
    const recent = lastAttempt?.fingerprint === fingerprint ? lastAttempt : undefined
    const reuseFor = options.refresh === true ? USAGE_REFRESH_FLOOR_MS : USAGE_REREAD_AFTER_MS
    if (recent && (now - recent.at < reuseFor || refusedCredential(recent.report))) {
      return recent.report
    }
    const retryAt = dependencies.cooldowns.active(fingerprint, now)
    if (retryAt !== undefined) {
      return report({ fingerprint, problem: { kind: 'rate-limited', retryAt } })
    }
    if (inFlight?.fingerprint === fingerprint) return inFlight.report
    const pending = readFresh(credential).finally(() => {
      if (inFlight?.report === pending) inFlight = undefined
    })
    inFlight = { fingerprint, report: pending }
    return pending
  }

  const reader: ProviderUsageReader = { providerId: spec.providerId, read }
  return reader
}
