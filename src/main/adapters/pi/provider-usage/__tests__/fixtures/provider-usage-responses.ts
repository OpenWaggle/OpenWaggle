/**
 * Provider usage answers in the shapes the providers send. None was read with an OpenWaggle
 * credential; each says where its shape comes from, so a parser is checked against the
 * provider's real field names and value types rather than ones made up for the test.
 */

/**
 * `GET https://chatgpt.com/backend-api/wham/usage` for a ChatGPT Pro sign-in, in the shape the
 * Codex CLI decodes (`codex-rs` `RateLimitStatusPayload`): `reset_at` in epoch seconds, `balance`
 * a numeric string.
 */
export const CODEX_PRO_USAGE = {
  account_id: 'account-1',
  plan_type: 'pro',
  rate_limit: {
    allowed: true,
    limit_reached: false,
    primary_window: {
      used_percent: 83,
      limit_window_seconds: 18000,
      reset_after_seconds: 5400,
      reset_at: 1784491827,
    },
    secondary_window: {
      used_percent: 41.25,
      limit_window_seconds: 604800,
      reset_after_seconds: 302400,
      reset_at: 1784991827,
    },
  },
  credits: { has_credits: false, unlimited: false, balance: '0' },
}

/** A business workspace member's answer: no rate limit, credits and a dollar spend limit. */
export const CODEX_BUSINESS_USAGE = {
  plan_type: 'business',
  rate_limit: null,
  credits: { has_credits: true, unlimited: false, balance: '62500.00' },
  spend_control: {
    individual_limit: { unit: 'usd', used: '8.104', limit: '150', used_percent: 5.4 },
  },
}

/**
 * `GET https://api.anthropic.com/api/oauth/usage` for a Claude Max sign-in: the legacy fields
 * and the newer `limits` list side by side, a per-model week, and extra usage turned on. From
 * OpenChamber's trimmed capture (`providers/claude/transforms.test.js`).
 */
export const CLAUDE_MAX_USAGE = {
  five_hour: { utilization: 5.0, resets_at: '2026-08-14T19:10:00.313090+00:00' },
  seven_day: { utilization: 4.0, resets_at: '2026-08-20T15:00:00.313112+00:00' },
  seven_day_opus: null,
  seven_day_sonnet: null,
  nimbus_quill: { utilization: 0.0, resets_at: null },
  limits: [
    {
      kind: 'session',
      group: 'session',
      percent: 5,
      resets_at: '2026-08-14T19:10:00.313090+00:00',
      scope: null,
      is_active: true,
    },
    {
      kind: 'weekly_all',
      group: 'weekly',
      percent: 4,
      resets_at: '2026-08-20T15:00:00.313112+00:00',
      scope: null,
      is_active: false,
    },
    {
      kind: 'weekly_scoped',
      group: 'weekly',
      percent: 12,
      resets_at: '2026-08-20T15:00:00.313301+00:00',
      scope: { model: { id: null, display_name: 'Fable' }, surface: null },
      is_active: false,
    },
  ],
  spend: {
    used: { amount_minor: 250, currency: 'USD', exponent: 2 },
    limit: { amount_minor: 10000, currency: 'USD', exponent: 2 },
    percent: 2.5,
    enabled: true,
  },
}

/** The same endpoint's older answer, with no `limits` list and extra usage off (2025 reports). */
export const CLAUDE_PRO_LEGACY_USAGE = {
  five_hour: { utilization: 100.0, resets_at: '2025-11-04T04:59:59.943648+00:00' },
  seven_day: { utilization: 35.0, resets_at: '2025-11-06T03:59:59.943679+00:00' },
  seven_day_oauth_apps: null,
  seven_day_opus: { utilization: 0.0, resets_at: null },
  extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null },
}

/**
 * `GET https://openrouter.ai/api/v1/key` for a funded key with a daily limit: OpenChamber's
 * observed values, with `limit_remaining` lowered so the window is 80% used.
 */
export const OPENROUTER_DAILY_LIMIT_KEY = {
  data: {
    label: 'sk-or-v1-abc...xyz',
    usage: 3.17561396,
    usage_daily: 0.0000018,
    usage_weekly: 0.0000018,
    usage_monthly: 3.17561396,
    limit: 30,
    limit_remaining: 6,
    limit_reset: 'daily',
    is_free_tier: false,
    is_management_key: false,
    include_byok_in_limit: false,
    byok_usage: 0,
  },
}

/** The same endpoint for a key with no limit: every limit field is null, never missing. */
export const OPENROUTER_UNCAPPED_KEY = {
  data: {
    label: 'sk-or-v1-def...uvw',
    limit: null,
    limit_remaining: null,
    limit_reset: null,
    usage_monthly: 12.5,
    is_free_tier: true,
    is_management_key: false,
  },
}

/** Rate-limit headers of an Anthropic API key's reply, as Anthropic's rate-limit docs list them. */
export const ANTHROPIC_API_KEY_REPLY_HEADERS = {
  'Anthropic-Ratelimit-Requests-Limit': '50',
  'anthropic-ratelimit-requests-remaining': '49',
  'anthropic-ratelimit-requests-reset': '2026-12-18T12:00:07Z',
  'anthropic-ratelimit-input-tokens-limit': '30000',
  'anthropic-ratelimit-input-tokens-remaining': '3000',
  'anthropic-ratelimit-input-tokens-reset': '2026-12-18T12:00:30Z',
  'anthropic-ratelimit-output-tokens-limit': '8000',
  'anthropic-ratelimit-output-tokens-remaining': '0',
  'anthropic-ratelimit-output-tokens-reset': '2026-12-18T12:00:45Z',
  'anthropic-ratelimit-tokens-limit': '38000',
  'anthropic-ratelimit-tokens-remaining': '3000',
  'anthropic-ratelimit-tokens-reset': '2026-12-18T12:00:30Z',
  'request-id': 'req_1',
}
