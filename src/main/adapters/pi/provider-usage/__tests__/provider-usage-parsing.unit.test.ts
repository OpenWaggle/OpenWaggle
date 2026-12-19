import { describe, expect, it } from 'vitest'
import { anthropicResponseUsageWindows, parseClaudeUsage } from '../anthropic-usage'
import { parseCodexUsage } from '../codex-usage'
import { openRouterResetAt, parseOpenRouterKeyUsage } from '../openrouter-usage'
import {
  ANTHROPIC_API_KEY_REPLY_HEADERS,
  CLAUDE_MAX_USAGE,
  CLAUDE_PRO_LEGACY_USAGE,
  CODEX_BUSINESS_USAGE,
  CODEX_PRO_USAGE,
  OPENROUTER_DAILY_LIMIT_KEY,
  OPENROUTER_UNCAPPED_KEY,
} from './fixtures/provider-usage-responses'

const NOW = Date.parse('2026-12-18T11:00:00Z')

describe('Codex usage answer', () => {
  it('reads the 5-hour and weekly windows and the plan, and leaves out a zero credit balance', () => {
    expect(parseCodexUsage(CODEX_PRO_USAGE, 'account-1')).toEqual({
      planName: 'ChatGPT Pro',
      windows: [
        { id: '5-hours', label: '5 hours', usedPercent: 83, resetsAt: 1784491827000 },
        { id: 'week', label: 'Week', usedPercent: 41.3, resetsAt: 1784991827000 },
      ],
    })
  })

  it('reads credits as a balance with no bar, and a dollar spend limit', () => {
    expect(parseCodexUsage(CODEX_BUSINESS_USAGE)?.windows).toEqual([
      { id: 'credits', label: 'Credits', usedPercent: null, resetsAt: null, detail: '62,500 left' },
      {
        id: 'spend-limit',
        label: 'Spend limit',
        usedPercent: 5.4,
        resetsAt: null,
        detail: '$8.10 of $150.00',
      },
    ])
  })

  it.each([
    ['another account than the sign-in', { ...CODEX_PRO_USAGE, account_id: 'account-2' }],
    ['no window', { plan_type: 'plus', rate_limit: null }],
    ['an array', []],
  ])('reads nothing from an answer with %s', (_case, body) => {
    expect(parseCodexUsage(body, 'account-1')).toBeUndefined()
  })
})

describe('Claude subscription usage answer', () => {
  it('prefers the limits list: 5 hours, the week, and a per-model week, plus extra usage', () => {
    expect(parseClaudeUsage(CLAUDE_MAX_USAGE)).toEqual({
      planName: 'Claude subscription',
      windows: [
        {
          id: 'five-hour',
          label: '5 hours',
          usedPercent: 5,
          resetsAt: Date.parse('2026-08-14T19:10:00.313Z'),
        },
        {
          id: 'week',
          label: 'Week',
          usedPercent: 4,
          resetsAt: Date.parse('2026-08-20T15:00:00.313Z'),
        },
        {
          id: 'week-fable',
          label: 'Week · Fable',
          usedPercent: 12,
          resetsAt: Date.parse('2026-08-20T15:00:00.313Z'),
        },
        {
          id: 'extra-usage',
          label: 'Extra usage',
          usedPercent: 2.5,
          resetsAt: null,
          detail: '$2.50 of $100.00',
        },
      ],
    })
  })

  it('reads the older fields when there is no limits list, and skips extra usage that is off', () => {
    expect(parseClaudeUsage(CLAUDE_PRO_LEGACY_USAGE)?.windows).toEqual([
      {
        id: 'five-hour',
        label: '5 hours',
        usedPercent: 100,
        resetsAt: Date.parse('2025-11-04T04:59:59.943Z'),
      },
      {
        id: 'week',
        label: 'Week',
        usedPercent: 35,
        resetsAt: Date.parse('2025-11-06T03:59:59.943Z'),
      },
      { id: 'week-opus', label: 'Week · Opus', usedPercent: 0, resetsAt: null },
    ])
  })

  it('reads nothing from an answer with no window', () => {
    expect(parseClaudeUsage({ five_hour: null, limits: 'nope' })).toBeUndefined()
  })
})

describe('OpenRouter key answer', () => {
  it('measures the daily limit by what remains of it, not all-time usage', () => {
    expect(parseOpenRouterKeyUsage(OPENROUTER_DAILY_LIMIT_KEY, NOW)).toEqual({
      planName: 'API key',
      windows: [
        {
          id: 'day',
          label: 'Day',
          usedPercent: 80,
          resetsAt: Date.parse('2026-12-19T00:00:00Z'),
          detail: '$24.00 of $30.00',
        },
        {
          id: 'month-spend',
          label: 'Spent this month',
          usedPercent: null,
          resetsAt: Date.parse('2027-01-01T00:00:00Z'),
          detail: '$3.18',
        },
      ],
    })
  })

  it('shows only the month’s spend for a key with no limit', () => {
    expect(parseOpenRouterKeyUsage(OPENROUTER_UNCAPPED_KEY, NOW)).toEqual({
      planName: 'Free tier',
      windows: [expect.objectContaining({ id: 'month-spend', detail: '$12.50' })],
    })
  })

  it('reads nothing from a management key, which has no inference limit', () => {
    const management = { data: { ...OPENROUTER_DAILY_LIMIT_KEY.data, is_management_key: true } }
    expect(parseOpenRouterKeyUsage(management, NOW)).toBeUndefined()
  })

  it.each([
    ['daily', '2026-12-19T00:00:00Z'],
    ['weekly', '2026-12-21T00:00:00Z'],
    ['monthly', '2027-01-01T00:00:00Z'],
  ] as const)('resets a %s limit at midnight UTC', (period, at) => {
    // 18 December 2026 is a Friday.
    expect(openRouterResetAt(period, NOW)).toBe(Date.parse(at))
  })
})

describe('Anthropic API key reply headers', () => {
  it('reads requests and input and output tokens per minute, whatever the header case', () => {
    expect(anthropicResponseUsageWindows(ANTHROPIC_API_KEY_REPLY_HEADERS)).toEqual([
      {
        id: 'requests',
        label: 'Requests per minute',
        usedPercent: 2,
        resetsAt: Date.parse('2026-12-18T12:00:07Z'),
        detail: '49 of 50 left',
      },
      {
        id: 'input-tokens',
        label: 'Input tokens per minute',
        usedPercent: 90,
        resetsAt: Date.parse('2026-12-18T12:00:30Z'),
        detail: '3,000 of 30,000 left',
      },
      {
        id: 'output-tokens',
        label: 'Output tokens per minute',
        usedPercent: 100,
        resetsAt: Date.parse('2026-12-18T12:00:45Z'),
        detail: '0 of 8,000 left',
      },
    ])
  })

  it('shows the combined token limit when the reply names no separate ones', () => {
    expect(
      anthropicResponseUsageWindows({
        'anthropic-ratelimit-tokens-limit': '1000',
        'anthropic-ratelimit-tokens-remaining': '250',
      }),
    ).toEqual([
      {
        id: 'tokens',
        label: 'Tokens per minute',
        usedPercent: 75,
        resetsAt: null,
        detail: '250 of 1,000 left',
      },
    ])
  })
})
