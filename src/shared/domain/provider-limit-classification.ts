import type { AgentErrorCode } from '../types/errors'
import { containsAny, containsStatus } from './error-text-match'

/**
 * The three provider-neutral kinds of limit (CONTEXT.md: Provider rate limit, Provider usage
 * limit, Provider credits). Codes stay provider-neutral: a new provider adds patterns, not codes.
 */
type ProviderLimitCode = Extract<
  AgentErrorCode,
  'insufficient-credits' | 'usage-limit-reached' | 'rate-limited'
>

// ─── Machine codes, read first: each names one kind of limit whatever the prose says ───

const USAGE_LIMIT_CODES = [
  // Sign in with ChatGPT: the subscription's shared limit, and a ChatGPT Business admin's limit.
  'subscription_sharing_usage_limit_exceeded',
  'subscription_sharing_workplace_individual_usage_limit_exceeded',
  // Codex.
  'usage_limit_reached',
  'usage_not_included',
  // OpenCode Go and free tier. Their text also names an "available balance" to switch to.
  'gousagelimiterror',
  'freeusagelimiterror',
] as const

/** Z.ai's plan limit: `"code":"1308"` in a raw body, or `[1308]` once extracted beside the text. */
const ZAI_PLAN_LIMIT_CODE = /"code"\s*:\s*"?1308(?!\d)|\[1308\]/

/**
 * Prose that only a used-up plan sends, read with the codes: OpenCode Go's bare "Monthly usage
 * limit reached. Enable available balance usage…" names a balance only as the way out.
 */
const USAGE_LIMIT_REACHED_PROSE = ['usage limit reached'] as const

const CREDIT_CODES = ['insufficient_quota', 'billing_error'] as const

// ─── Prose, the fallback ───

const MONEY_PHRASES = [
  'credit balance',
  'insufficient credits',
  'purchase credits',
  'out of credits',
  'requires more credits',
  'insufficient balance',
  'available balance',
  'spending limit',
  'spending cap',
  'out of budget',
] as const

/**
 * Whole words: `load balancer` is no balance. A bare "budget" is left out: a thinking budget
 * over the token limit is no money; a gateway's "out of budget" is in MONEY_PHRASES.
 */
const MONEY_WORD = /\b(?:credits?|balance)\b/
const LIMIT_WORDS = ['quota', 'limit', 'exceeded', 'insufficient', 'exhausted', 'used up'] as const

/** A provider limit counts as money only when it says so. */
function namesMoney(lower: string) {
  return (
    containsAny(lower, MONEY_PHRASES) ||
    (lower.includes('billing') && !lower.includes('billing address')) ||
    (lower.includes('payment required') && !lower.includes('subscription')) ||
    (MONEY_WORD.test(lower) &&
      (containsAny(lower, LIMIT_WORDS) || containsStatus(lower, ['429', '402'])))
  )
}

const PLAN_ALLOWANCE_PHRASES = [
  'usage limit',
  'usage cap',
  'allowance',
  'monthly limit',
  'weekly limit',
  'daily limit',
  'plan limit',
  "plan's limit",
] as const

/** Google AI Ultra's own allowance text, as Pi reads it. */
const REACHED_PERIOD_LIMIT = /reached (?:your monthly|today's) .*?(?:allowance|limit)/

/** A quota with no money word: it resets with the plan's period rather than with a payment. */
const AMBIGUOUS_QUOTA_PHRASES = [
  'quota exceeded',
  'exceeded quota',
  'quota_exceeded',
  'exceeded your current quota',
  'resource_exhausted',
] as const

function namesPlanAllowance(lower: string) {
  return (
    containsAny(lower, PLAN_ALLOWANCE_PHRASES) ||
    REACHED_PERIOD_LIMIT.test(lower) ||
    (/\bplan\b/.test(lower) && containsAny(lower, ['usage', 'quota'])) ||
    containsAny(lower, AMBIGUOUS_QUOTA_PHRASES)
  )
}

/**
 * A 429 is a rate limit whatever else the text says. Rate-limit prose alone is not, beside a 401 or
 * 403: an auth failure that links to rate-limit docs still needs its key fixed, not a Retry.
 */
function isRateLimited(lower: string) {
  return (
    containsStatus(lower, ['429']) ||
    (containsAny(lower, ['rate limit', 'rate_limit', 'too many requests']) &&
      !containsStatus(lower, ['401', '403']))
  )
}

/**
 * The kind of provider limit a lowercased error message reports, or `null` when it reports none.
 * Codes first, prose as fallback: a provider's machine code decides, then money words make it
 * credits, then a plan allowance or a quota without money makes it a usage limit, and any other
 * 429 or rate limit is a rate limit. Runs before the authentication rule, since limit messages
 * often suggest "use an API key instead" (#633).
 */
export function providerLimitCode(lower: string) {
  if (
    containsAny(lower, USAGE_LIMIT_CODES) ||
    ZAI_PLAN_LIMIT_CODE.test(lower) ||
    containsAny(lower, USAGE_LIMIT_REACHED_PROSE)
  ) {
    return 'usage-limit-reached' satisfies ProviderLimitCode
  }
  if (containsAny(lower, CREDIT_CODES) || namesMoney(lower)) {
    return 'insufficient-credits' satisfies ProviderLimitCode
  }
  if (namesPlanAllowance(lower)) return 'usage-limit-reached' satisfies ProviderLimitCode
  if (isRateLimited(lower)) return 'rate-limited' satisfies ProviderLimitCode
  return null
}
