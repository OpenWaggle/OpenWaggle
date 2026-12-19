import {
  bearerGet,
  createEndpointUsageReader,
  DEFAULT_USAGE_COOLDOWN,
  type EndpointUsageDependencies,
  type UsageFetch,
} from './endpoint-usage-reader'
import {
  credentialFingerprint,
  fieldsAt,
  fieldsOf,
  formatUsd,
  numberOf,
  type PiUsageCredentialSource,
  resolveUsageApiKey,
  usedPercentOf,
} from './usage-inputs'

export const OPENROUTER_PROVIDER_ID = 'openrouter'
/**
 * The key's own limit and spend, readable with any inference key. `/credits` needs a management
 * key and answers zeros to an inference key, so it is never read.
 */
export const OPENROUTER_KEY_URL = 'https://openrouter.ai/api/v1/key'
const DAYS_PER_WEEK = 7

interface OpenRouterCredential {
  readonly fingerprint: string
  readonly key: string
}

const LIMIT_PERIODS = {
  daily: { id: 'day', label: 'Day' },
  weekly: { id: 'week', label: 'Week' },
  monthly: { id: 'month', label: 'Month' },
} as const

function isLimitPeriod(value: unknown): value is keyof typeof LIMIT_PERIODS {
  return value === 'daily' || value === 'weekly' || value === 'monthly'
}

/** OpenRouter resets a key's limit at midnight UTC: the next day, Monday, or the 1st. */
export function openRouterResetAt(period: keyof typeof LIMIT_PERIODS, now: number) {
  const date = new Date(now)
  const [year, month, day] = [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()]
  if (period === 'daily') return Date.UTC(year, month, day + 1)
  if (period === 'monthly') return Date.UTC(year, month + 1, 1)
  const daysToMonday = (DAYS_PER_WEEK + 1 - date.getUTCDay()) % DAYS_PER_WEEK || DAYS_PER_WEEK
  return Date.UTC(year, month, day + daysToMonday)
}

/**
 * The key's spending limit. `limit - limit_remaining` is what counts against it this period;
 * `usage` is all-time and would overstate it. A null `limit` is an uncapped key.
 */
function keyLimitWindow(data: ReadonlyMap<string, unknown>, now: number) {
  const limit = numberOf(data.get('limit'))
  if (limit === undefined || limit <= 0) return []
  const remaining = numberOf(data.get('limit_remaining'))
  const period = data.get('limit_reset')
  const named = isLimitPeriod(period)
    ? LIMIT_PERIODS[period]
    : { id: 'key-limit', label: 'Key limit' }
  const used = remaining === undefined ? undefined : Math.max(0, limit - remaining)
  return [
    {
      id: named.id,
      label: named.label,
      usedPercent: used === undefined ? null : usedPercentOf(used, limit),
      resetsAt: isLimitPeriod(period) ? openRouterResetAt(period, now) : null,
      detail:
        used === undefined
          ? `Limit ${formatUsd(limit)}`
          : `${formatUsd(used)} of ${formatUsd(limit)}`,
    },
  ]
}

/** What the key spent this UTC month, with no limit to measure it against. */
function monthSpendWindow(data: ReadonlyMap<string, unknown>, now: number) {
  const spent = numberOf(data.get('usage_monthly'))
  if (spent === undefined || spent < 0) return []
  return [
    {
      id: 'month-spend',
      label: 'Spent this month',
      usedPercent: null,
      resetsAt: openRouterResetAt('monthly', now),
      detail: formatUsd(spent),
    },
  ]
}

/** OpenRouter's `/key` answer as rows, or undefined when it carries none or is a management key. */
export function parseOpenRouterKeyUsage(body: unknown, now: number) {
  const data = fieldsAt(fieldsOf(body), 'data')
  if (!data || data.get('is_management_key') === true) return undefined
  const windows = [...keyLimitWindow(data, now), ...monthSpendWindow(data, now)]
  if (windows.length === 0) return undefined
  return { planName: data.get('is_free_tier') === true ? 'Free tier' : 'API key', windows }
}

export function createOpenRouterUsageReader(
  input: {
    readonly credentials: PiUsageCredentialSource
    readonly fetch: UsageFetch
  },
  dependencies: EndpointUsageDependencies,
) {
  return createEndpointUsageReader<OpenRouterCredential>(
    {
      providerId: OPENROUTER_PROVIDER_ID,
      providerName: 'OpenRouter',
      credential: () => {
        const key = resolveUsageApiKey(
          input.credentials(OPENROUTER_PROVIDER_ID),
          'OPENROUTER_API_KEY',
        )
        if (key.kind === 'command') return { problem: { kind: 'key-command' } }
        if (key.kind === 'none') return { problem: { kind: 'signed-out' } }
        return { fingerprint: credentialFingerprint(OPENROUTER_PROVIDER_ID, key.key), key: key.key }
      },
      request: (credential, signal) =>
        bearerGet(
          input.fetch,
          OPENROUTER_KEY_URL,
          { Authorization: `Bearer ${credential.key}` },
          signal,
        ),
      parse: (body) => parseOpenRouterKeyUsage(body, dependencies.now()),
      // An inference key OpenRouter refuses is not a sign-in that expired.
      unauthorized: () => ({ kind: 'not-allowed' }),
      cooldown: DEFAULT_USAGE_COOLDOWN,
    },
    dependencies,
  )
}
