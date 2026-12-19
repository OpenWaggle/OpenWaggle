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
  formatCount,
  formatUsd,
  nonEmptyStringOf,
  numberOf,
  percentOf,
  type PiUsageCredentialSource,
  timestampOf,
  type UsageFields,
  usedPercentOf,
  windowId,
  windowLabel,
} from './usage-inputs'

/**
 * Pi's legacy ChatGPT Plus/Pro (Codex) sign-in. Pi's current Sign in with ChatGPT, on the `openai`
 * provider, has no reader: OpenAI refuses its token at this endpoint and offers no other.
 */
export const CODEX_PROVIDER_ID = 'openai-codex'
/** The endpoint the Codex CLI reads its own limits from (`codex-rs/backend-client`). */
export const CODEX_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'

interface CodexCredential {
  readonly fingerprint: string
  readonly access: string
  readonly accountId?: string
  readonly expires?: number
}

/** `pro` → `Pro`, `team` → `Team`; OpenAI names the plan in lower case. */
function planNameOf(plan: unknown) {
  const name = nonEmptyStringOf(plan)
  return name ? `${name.charAt(0).toUpperCase()}${name.slice(1)}` : null
}

function rateLimitWindow(window: UsageFields | undefined) {
  const used = numberOf(window?.get('used_percent'))
  if (!window || used === undefined) return []
  const label = windowLabel(numberOf(window.get('limit_window_seconds')))
  return [
    {
      id: windowId(label),
      label,
      usedPercent: percentOf(used),
      resetsAt: timestampOf(window.get('reset_at')),
    },
  ]
}

/**
 * Prepaid credits: a count, not dollars. Shown only when the account has some or is unlimited,
 * since every plan's answer carries `credits` with a zero balance.
 */
function creditsWindow(credits: UsageFields | undefined) {
  if (!credits) return []
  const balance = numberOf(credits.get('balance'))
  if (credits.get('unlimited') === true) {
    return [
      { id: 'credits', label: 'Credits', usedPercent: null, resetsAt: null, detail: 'Unlimited' },
    ]
  }
  if (credits.get('has_credits') !== true && (balance === undefined || balance <= 0)) return []
  if (balance === undefined) return []
  return [
    {
      id: 'credits',
      label: 'Credits',
      usedPercent: null,
      resetsAt: null,
      detail: `${formatCount(balance)} left`,
    },
  ]
}

/** A workspace's spend limit for one member: dollars when `unit` is `usd`, else credits. */
function spendLimitWindow(limit: UsageFields | undefined) {
  if (!limit) return []
  const used = numberOf(limit.get('used'))
  const cap = numberOf(limit.get('limit'))
  const reported = numberOf(limit.get('used_percent'))
  const usedPercent =
    reported === undefined
      ? used === undefined || cap === undefined
        ? null
        : usedPercentOf(used, cap)
      : percentOf(reported)
  if (usedPercent === null) return []
  const usd = limit.get('unit') === 'usd'
  const detail =
    used === undefined || cap === undefined
      ? undefined
      : usd
        ? `${formatUsd(used)} of ${formatUsd(cap)}`
        : `${formatCount(used)} of ${formatCount(cap)} credits`
  return [
    {
      id: 'spend-limit',
      label: 'Spend limit',
      usedPercent,
      resetsAt: null,
      ...(detail === undefined ? {} : { detail }),
    },
  ]
}

/**
 * The Codex usage answer as rows: the primary window (5 hours) and the secondary (Week), credits
 * when the account has any, and a workspace spend limit. Undefined when it carries none, or
 * when it names another account than the sign-in's.
 */
export function parseCodexUsage(body: unknown, accountId?: string) {
  const payload = fieldsOf(body)
  if (!payload) return undefined
  const returnedAccount = nonEmptyStringOf(payload.get('account_id'))
  if (accountId && returnedAccount && returnedAccount !== accountId) return undefined
  const rateLimit = fieldsAt(payload, 'rate_limit')
  const windows = [
    ...rateLimitWindow(fieldsAt(rateLimit, 'primary_window')),
    ...rateLimitWindow(fieldsAt(rateLimit, 'secondary_window')),
    ...creditsWindow(fieldsAt(payload, 'credits')),
    ...spendLimitWindow(fieldsAt(fieldsAt(payload, 'spend_control'), 'individual_limit')),
  ]
  if (windows.length === 0) return undefined
  const plan = planNameOf(payload.get('plan_type'))
  return { planName: plan ? `ChatGPT ${plan}` : 'ChatGPT', windows }
}

/** OpenAI's 401 for a sign-in its access rules refuse this endpoint, unlike an expired one. */
function codexUnauthorized(body: unknown) {
  const type = fieldsAt(fieldsOf(body), 'error')?.get('type')
  return type === 'rejected_by_access_enforcement'
    ? ({ kind: 'not-allowed' } as const)
    : ({ kind: 'sign-in-expired' } as const)
}

export function createCodexUsageReader(
  input: {
    readonly credentials: PiUsageCredentialSource
    readonly fetch: UsageFetch
  },
  dependencies: EndpointUsageDependencies,
) {
  return createEndpointUsageReader<CodexCredential>(
    {
      providerId: CODEX_PROVIDER_ID,
      providerName: 'OpenAI Codex',
      credential: () => {
        const stored = input.credentials(CODEX_PROVIDER_ID)
        if (stored?.type !== 'oauth') return { problem: { kind: 'signed-out' } }
        return {
          fingerprint: credentialFingerprint(CODEX_PROVIDER_ID, stored.access),
          access: stored.access,
          ...(stored.accountId === undefined ? {} : { accountId: stored.accountId }),
          ...(stored.expires === undefined ? {} : { expires: stored.expires }),
        }
      },
      request: (credential, signal) =>
        bearerGet(
          input.fetch,
          CODEX_USAGE_URL,
          {
            Authorization: `Bearer ${credential.access}`,
            ...(credential.accountId ? { 'ChatGPT-Account-Id': credential.accountId } : {}),
          },
          signal,
        ),
      parse: (body, credential) => parseCodexUsage(body, credential.accountId),
      unauthorized: codexUnauthorized,
      cooldown: DEFAULT_USAGE_COOLDOWN,
    },
    dependencies,
  )
}
