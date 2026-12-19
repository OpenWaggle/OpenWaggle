/**
 * How much of a provider's usage allowance is used (#511, ADR 0091): what the Session Host reads
 * from the provider for the Session Summary's Usage section. Only these normalized rows cross to
 * the window; credentials, provider payloads and headers stay in the Host.
 */

/**
 * One usage window: a limit the provider counts over a period ("5 hours", "Week"), or a balance
 * with no period ("Credits").
 */
export interface ProviderUsageWindow {
  /** Stable within a provider, such as `five-hour`, `week` or `credits`. */
  readonly id: string
  /** What the row is called: "5 hours", "Week", "Week · Opus", "Credits". */
  readonly label: string
  /** Percent of the allowance used, 0 or more; may pass 100. Null for a balance with no limit. */
  readonly usedPercent: number | null
  /** When the window refills, in epoch milliseconds, when the provider says. */
  readonly resetsAt: number | null
  /** What the bar does not say, such as "$8.10 of $150.00" or "62,500 credits". */
  readonly detail?: string
}

/** Where the numbers came from: the provider's usage endpoint, or the latest reply's headers. */
export type ProviderUsageSource = 'usage-endpoint' | 'response-headers'

/** Why the latest read did not give fresh numbers. The rows, if any, are the last ones read. */
export type ProviderUsageProblem =
  /** The usage endpoint answered 429; the Host asks again only after `retryAt`. */
  | { readonly kind: 'rate-limited'; readonly retryAt: number }
  /** The stored sign-in has expired. The Host never renews a sign-in to read usage. */
  | { readonly kind: 'sign-in-expired' }
  /** The provider refused this credential for its usage endpoint. */
  | { readonly kind: 'not-allowed' }
  /** No credential to read with: signed out, or an API key the Host cannot resolve. */
  | { readonly kind: 'signed-out' }
  /** The API key comes from a shell command, which the Host does not run to read usage. */
  | { readonly kind: 'key-command' }
  /** The network failed, the provider failed, or its answer could not be read. */
  | { readonly kind: 'unavailable' }
  /** Response headers are the only source, and no reply from the provider has come yet. */
  | { readonly kind: 'no-reply-yet' }

export interface ProviderUsageReport {
  readonly providerId: string
  /** The provider as the person knows it: "OpenAI Codex", "Anthropic", "OpenRouter". */
  readonly providerName: string
  /** The plan or kind of account, when known: "Pro", "Claude subscription", "API key". */
  readonly planName: string | null
  readonly source: ProviderUsageSource
  readonly windows: readonly ProviderUsageWindow[]
  /** When the provider reported these numbers, in epoch milliseconds; null before any read. */
  readonly updatedAt: number | null
  readonly problem?: ProviderUsageProblem
}

export interface ProviderUsageReadOptions {
  /** The person asked: read again even when the last read is recent. A cooldown still holds. */
  readonly refresh?: boolean
}
