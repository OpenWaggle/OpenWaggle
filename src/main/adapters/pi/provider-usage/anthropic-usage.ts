import type { ProviderUsageReport, ProviderUsageWindow } from '@shared/types/provider-usage'
import {
  bearerGet,
  CLAUDE_USAGE_COOLDOWN,
  createEndpointUsageReader,
  type EndpointUsageDependencies,
  type UsageFetch,
} from './endpoint-usage-reader'
import {
  credentialFingerprint,
  fieldsAt,
  fieldsOf,
  formatCount,
  formatUsd,
  nonEmptyStringOf,
  numberOf,
  percentOf,
  type PiUsageCredentialSource,
  timestampOf,
  type UsageFields,
  usedPercentOf,
} from './usage-inputs'

export const ANTHROPIC_PROVIDER_ID = 'anthropic'
/** The endpoint Anthropic's own CLI reads a subscription sign-in's limits from. */
export const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
const OAUTH_BETA = 'oauth-2025-04-20'
const DECIMAL_BASE = 10
/** Minor units per major unit when the answer names no exponent: cents. */
const DEFAULT_MONEY_EXPONENT = 2

interface ClaudeCredential {
  readonly fingerprint: string
  readonly access: string
  readonly expires?: number
}

function percentWindow(id: string, label: string, percent: unknown, resetsAt: unknown) {
  const used = numberOf(percent)
  if (used === undefined) return []
  return [{ id, label, usedPercent: percentOf(used), resetsAt: timestampOf(resetsAt) }]
}

/** The older answer: `five_hour`, `seven_day` and per-model weeks, each with `utilization`. */
function legacyWindows(payload: UsageFields) {
  const window = (name: string, id: string, label: string) => {
    const fields = fieldsAt(payload, name)
    return percentWindow(id, label, fields?.get('utilization'), fields?.get('resets_at'))
  }
  return [
    ...window('five_hour', 'five-hour', '5 hours'),
    ...window('seven_day', 'week', 'Week'),
    ...window('seven_day_opus', 'week-opus', 'Week · Opus'),
    ...window('seven_day_sonnet', 'week-sonnet', 'Week · Sonnet'),
  ]
}

/** The newer answer: a `limits` list of `session`, `weekly_all` and per-model `weekly_scoped`. */
function limitWindows(limits: readonly unknown[]) {
  return limits.flatMap((entry) => {
    const limit = fieldsOf(entry)
    if (!limit) return []
    const percent = limit.get('percent')
    const resetsAt = limit.get('resets_at')
    const kind = limit.get('kind')
    if (kind === 'session') return percentWindow('five-hour', '5 hours', percent, resetsAt)
    if (kind === 'weekly_all') return percentWindow('week', 'Week', percent, resetsAt)
    const model = nonEmptyStringOf(fieldsAt(fieldsAt(limit, 'scope'), 'model')?.get('display_name'))
    if (kind !== 'weekly_scoped' || !model) return []
    return percentWindow(`week-${model.toLowerCase()}`, `Week · ${model}`, percent, resetsAt)
  })
}

/** Money in minor units with its exponent, as the newer `spend` block reports it. */
function amountOf(money: UsageFields | undefined) {
  const minor = numberOf(money?.get('amount_minor'))
  if (minor === undefined) return undefined
  return minor / DECIMAL_BASE ** (numberOf(money?.get('exponent')) ?? DEFAULT_MONEY_EXPONENT)
}

/** Extra usage the person turned on beyond the plan, when it is on. */
function extraUsageWindow(payload: UsageFields) {
  const spend = fieldsAt(payload, 'spend')
  if (spend?.get('enabled') === true) {
    const used = amountOf(fieldsAt(spend, 'used'))
    const limit = amountOf(fieldsAt(spend, 'limit'))
    const percent = numberOf(spend.get('percent'))
    if (percent === undefined && used === undefined) return []
    const detail =
      used === undefined
        ? undefined
        : limit === undefined
          ? `${formatUsd(used)} used`
          : `${formatUsd(used)} of ${formatUsd(limit)}`
    return [
      {
        id: 'extra-usage',
        label: 'Extra usage',
        usedPercent: percent === undefined ? null : percentOf(percent),
        resetsAt: null,
        ...(detail === undefined ? {} : { detail }),
      },
    ]
  }
  const extra = fieldsAt(payload, 'extra_usage')
  if (extra?.get('is_enabled') !== true) return []
  // Its amounts' unit is not documented, so only the percent is shown.
  return percentWindow('extra-usage', 'Extra usage', extra.get('utilization'), null)
}

/** A Claude subscription's usage answer as rows, or undefined when it carries none. */
export function parseClaudeUsage(body: unknown) {
  const payload = fieldsOf(body)
  if (!payload) return undefined
  const limits = payload.get('limits')
  const windows = [
    ...(Array.isArray(limits) && limits.length > 0 ? limitWindows(limits) : legacyWindows(payload)),
    ...extraUsageWindow(payload),
  ]
  // Pi stores no plan name with the sign-in, and the answer names none.
  return windows.length === 0 ? undefined : { planName: 'Claude subscription', windows }
}

/**
 * The Claude subscription sign-in's reader. Only an OAuth sign-in reads the endpoint; an API key
 * has none, and its rows come from the latest reply's headers instead.
 */
export function createClaudeUsageReader(
  input: {
    readonly credentials: PiUsageCredentialSource
    readonly fetch: UsageFetch
  },
  dependencies: EndpointUsageDependencies,
) {
  return createEndpointUsageReader<ClaudeCredential>(
    {
      providerId: ANTHROPIC_PROVIDER_ID,
      providerName: 'Anthropic',
      credential: () => {
        const stored = input.credentials(ANTHROPIC_PROVIDER_ID)
        if (stored?.type !== 'oauth') return { problem: { kind: 'signed-out' } }
        return {
          fingerprint: credentialFingerprint(ANTHROPIC_PROVIDER_ID, stored.access),
          access: stored.access,
          ...(stored.expires === undefined ? {} : { expires: stored.expires }),
        }
      },
      request: (credential, signal) =>
        bearerGet(
          input.fetch,
          CLAUDE_USAGE_URL,
          { Authorization: `Bearer ${credential.access}`, 'anthropic-beta': OAUTH_BETA },
          signal,
        ),
      parse: (body) => parseClaudeUsage(body),
      cooldown: CLAUDE_USAGE_COOLDOWN,
    },
    dependencies,
  )
}

/**
 * Anthropic's per-minute limits an API key's replies carry in `anthropic-ratelimit-*` headers.
 * Input and output tokens are counted apart; `tokens` is their combined limit, shown only when
 * the reply names no separate ones.
 */
const RATE_LIMIT_HEADERS = [
  { id: 'requests', label: 'Requests per minute', prefix: 'anthropic-ratelimit-requests' },
  {
    id: 'input-tokens',
    label: 'Input tokens per minute',
    prefix: 'anthropic-ratelimit-input-tokens',
  },
  {
    id: 'output-tokens',
    label: 'Output tokens per minute',
    prefix: 'anthropic-ratelimit-output-tokens',
  },
  { id: 'tokens', label: 'Tokens per minute', prefix: 'anthropic-ratelimit-tokens' },
] as const

/** The rows a reply's rate-limit headers give, or none when it carries none. */
export function anthropicResponseUsageWindows(headers: Readonly<Record<string, string>>) {
  const lower = new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]))
  const windows = RATE_LIMIT_HEADERS.flatMap(({ id, label, prefix }) => {
    const limit = numberOf(lower.get(`${prefix}-limit`))
    const remaining = numberOf(lower.get(`${prefix}-remaining`))
    if (limit === undefined || remaining === undefined || limit <= 0) return []
    return [
      {
        id,
        label,
        usedPercent: usedPercentOf(Math.max(0, limit - remaining), limit),
        resetsAt: timestampOf(lower.get(`${prefix}-reset`)),
        detail: `${formatCount(remaining)} of ${formatCount(limit)} left`,
      },
    ]
  })
  const separate = windows.some(({ id }) => id === 'input-tokens' || id === 'output-tokens')
  return separate ? windows.filter(({ id }) => id !== 'tokens') : windows
}

interface RecordedReply {
  readonly windows: readonly ProviderUsageWindow[]
  readonly at: number
}

/**
 * The rate limits of Anthropic's latest reply in this Session Host, from any Run (ADR 0091). The
 * provider-rate-limit extension notes each reply's headers through Pi's `after_provider_response`;
 * only rows are kept, never a header that could carry anything else.
 */
export function createAnthropicResponseUsage() {
  let latest: RecordedReply | undefined
  return {
    note(providerId: string, headers: Readonly<Record<string, string>>, at: number) {
      if (providerId !== ANTHROPIC_PROVIDER_ID) return
      const windows = anthropicResponseUsageWindows(headers)
      if (windows.length > 0) latest = { windows, at }
    },
    latest: () => latest,
  }
}

export type AnthropicResponseUsage = ReturnType<typeof createAnthropicResponseUsage>

/** The Session Host's one record: every Run in this process notes into it. */
export const anthropicResponseUsage = createAnthropicResponseUsage()

/** An Anthropic API key's reader: the latest reply's headers are the only source it has. */
export function createAnthropicResponseUsageReader(record: AnthropicResponseUsage) {
  return {
    providerId: ANTHROPIC_PROVIDER_ID,
    read: () => {
      const latest = record.latest()
      const report: ProviderUsageReport = {
        providerId: ANTHROPIC_PROVIDER_ID,
        providerName: 'Anthropic',
        planName: 'API key',
        source: 'response-headers',
        windows: latest?.windows ?? [],
        updatedAt: latest?.at ?? null,
        ...(latest ? {} : { problem: { kind: 'no-reply-yet' } }),
      }
      return Promise.resolve(report)
    },
  }
}
