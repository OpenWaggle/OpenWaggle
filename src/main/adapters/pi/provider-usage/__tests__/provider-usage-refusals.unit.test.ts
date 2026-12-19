import fs from 'node:fs/promises'
import type { Credential } from '@earendil-works/pi-ai'
import { TIME_UNIT } from '@shared/constants/time'
import { describe, expect, it } from 'vitest'
import { USAGE_REFRESH_FLOOR_MS } from '../endpoint-usage-reader'
import {
  CLAUDE_PRO_LEGACY_USAGE,
  CODEX_PRO_USAGE,
  OPENROUTER_DAILY_LIMIT_KEY,
} from './fixtures/provider-usage-responses'
import {
  CLAUDE_TOKEN,
  codexSignIn,
  NOW,
  rateLimited,
  usageHarness,
} from './fixtures/provider-usage-harness'

const LATER = NOW + TIME_UNIT.FOUR_HOURS_MS

function claudeSignIn(access = CLAUDE_TOKEN) {
  const credential: Credential = { type: 'oauth', access, refresh: 'r', expires: LATER }
  return { anthropic: credential }
}

function codexWithToken(access: string) {
  return { 'openai-codex': { ...codexSignIn()['openai-codex'], access } }
}

function openRouterKey(key: string) {
  const credential: Credential = { type: 'api_key', key }
  return { openrouter: credential }
}

const refusal = (status: number, body = '{}') => new Response(body, { status })

const REFUSALS = [
  {
    name: 'a Codex 401',
    providerId: 'openai-codex',
    auth: codexSignIn(),
    changed: codexWithToken('renewed'),
    answer: () => refusal(401, '{"error":{"type":"token_expired"}}'),
    kind: 'sign-in-expired',
    fresh: () => Response.json(CODEX_PRO_USAGE),
  },
  {
    name: 'OpenAI’s access-enforcement 401',
    providerId: 'openai-codex',
    auth: codexSignIn(),
    changed: codexWithToken('renewed'),
    answer: () => refusal(401, '{"error":{"type":"rejected_by_access_enforcement"}}'),
    kind: 'not-allowed',
    fresh: () => Response.json(CODEX_PRO_USAGE),
  },
  {
    name: 'a Codex 403',
    providerId: 'openai-codex',
    auth: codexSignIn(),
    changed: codexWithToken('renewed'),
    answer: () => refusal(403),
    kind: 'not-allowed',
    fresh: () => Response.json(CODEX_PRO_USAGE),
  },
  {
    name: 'a Claude 401',
    providerId: 'anthropic',
    auth: claudeSignIn(),
    changed: claudeSignIn('renewed'),
    answer: () => refusal(401),
    kind: 'sign-in-expired',
    fresh: () => Response.json(CLAUDE_PRO_LEGACY_USAGE),
  },
  {
    name: 'an OpenRouter 401',
    providerId: 'openrouter',
    auth: openRouterKey('sk-or-old'),
    changed: openRouterKey('sk-or-new'),
    answer: () => refusal(401),
    kind: 'not-allowed',
    fresh: () => Response.json(OPENROUTER_DAILY_LIMIT_KEY),
  },
] as const

describe('provider usage refusals', () => {
  // A refused credential would be refused again: it is not sent until Pi stores another (ADR 0091).
  it.each(REFUSALS)('holds the credential after $name until it changes', async (refused) => {
    const usage = await usageHarness(refused.auth)
    usage.answer(refused.answer())

    await expect(usage.read(refused.providerId)).resolves.toMatchObject({
      problem: { kind: refused.kind },
    })
    // Only the usage endpoint was asked: nothing such as a token refresh.
    expect(usage.fetch).toHaveBeenCalledOnce()

    usage.advance(TIME_UNIT.FIVE_MINUTES_MS)
    await expect(usage.read(refused.providerId, true)).resolves.toMatchObject({
      problem: { kind: refused.kind },
    })
    expect(usage.fetch).toHaveBeenCalledOnce()

    await fs.writeFile(usage.authPath, JSON.stringify(refused.changed))
    usage.answer(refused.fresh())
    const report = await usage.read(refused.providerId)
    expect(report?.problem).toBeUndefined()
    expect(usage.fetch).toHaveBeenCalledTimes(2)
  })

  it('cools down at least as long as Refresh’s floor when a 429 asks for no wait', async () => {
    const usage = await usageHarness(claudeSignIn())
    usage.answer(rateLimited('0'))
    await expect(usage.read('anthropic')).resolves.toMatchObject({
      problem: { kind: 'rate-limited', retryAt: NOW + USAGE_REFRESH_FLOOR_MS },
    })
  })
})
