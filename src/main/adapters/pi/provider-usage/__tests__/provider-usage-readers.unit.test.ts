import fs from 'node:fs/promises'
import path from 'node:path'
import type { Credential } from '@earendil-works/pi-ai'
import { TIME_UNIT } from '@shared/constants/time'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../../test-support/temporary-test-directory'
import { CLAUDE_USAGE_URL, createAnthropicResponseUsage } from '../anthropic-usage'
import { CODEX_USAGE_URL } from '../codex-usage'
import {
  CLAUDE_USAGE_COOLDOWN,
  createUsageCooldowns,
  USAGE_REFRESH_FLOOR_MS,
  USAGE_REREAD_AFTER_MS,
} from '../endpoint-usage-reader'
import { OPENROUTER_KEY_URL } from '../openrouter-usage'
import { piStoredUsageCredentials } from '../usage-inputs'
import {
  createProviderUsageReaders,
  createProviderUsageService,
} from '../provider-usage-service-live'
import {
  ANTHROPIC_API_KEY_REPLY_HEADERS,
  CLAUDE_PRO_LEGACY_USAGE,
  CODEX_PRO_USAGE,
  OPENROUTER_DAILY_LIMIT_KEY,
} from './fixtures/provider-usage-responses'

const NOW = Date.parse('2026-12-18T11:00:00Z')
const CODEX_TOKEN = 'codex-access-token'
const CLAUDE_TOKEN = 'claude-access-token'

type FetchArguments = [url: string, init: RequestInit]

async function harness(auth: Readonly<Record<string, Credential>>) {
  const directory = await temporaryTestDirectory('provider-usage-')
  const authPath = path.join(directory, 'auth.json')
  await fs.writeFile(authPath, JSON.stringify(auth), { mode: 0o600 })
  let now = NOW
  const answers: (Response | Error)[] = []
  const fetch = vi.fn((..._request: FetchArguments) => {
    const next = answers.shift() ?? Response.json(CODEX_PRO_USAGE)
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  })
  const responseUsage = createAnthropicResponseUsage()
  const readers = createProviderUsageReaders({
    credentials: piStoredUsageCredentials(authPath),
    fetch,
    now: () => now,
    cooldowns: createUsageCooldowns(),
    responseUsage,
  })
  const service = createProviderUsageService(readers)
  return {
    authPath,
    fetch,
    responseUsage,
    answer: (...responses: (Response | Error)[]) => answers.push(...responses),
    advance: (ms: number) => {
      now += ms
    },
    read: (providerId: string, refresh = false) =>
      Effect.runPromise(service.read(providerId, refresh ? { refresh } : {})),
  }
}

function codexSignIn(expires = NOW + TIME_UNIT.FOUR_HOURS_MS) {
  const credential: Credential = {
    type: 'oauth',
    access: CODEX_TOKEN,
    refresh: 'codex-refresh-token',
    expires,
    accountId: 'account-1',
  }
  return { 'openai-codex': credential }
}

const rateLimited = (retryAfter?: string) =>
  new Response('{}', {
    status: 429,
    headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
  })

describe('provider usage readers', () => {
  it('answers null for a provider with no reader, so the Summary shows no Usage section', async () => {
    const usage = await harness(codexSignIn())
    await expect(usage.read('google')).resolves.toBeNull()
    // Sign in with ChatGPT: OpenAI refuses its token at the usage endpoint and has no other.
    await expect(usage.read('openai')).resolves.toBeNull()
    await expect(usage.read('amazon-bedrock')).resolves.toBeNull()
    expect(usage.fetch).not.toHaveBeenCalled()
  })

  it('sends the sign-in as a bearer to the Codex endpoint and refuses redirects', async () => {
    const usage = await harness(codexSignIn())
    const report = await usage.read('openai-codex')

    expect(usage.fetch).toHaveBeenCalledOnce()
    const [url, init] = usage.fetch.mock.calls[0] ?? []
    expect(url).toBe(CODEX_USAGE_URL)
    expect(init).toMatchObject({
      method: 'GET',
      redirect: 'error',
      headers: { Authorization: `Bearer ${CODEX_TOKEN}`, 'ChatGPT-Account-Id': 'account-1' },
    })
    expect(report).toMatchObject({
      providerName: 'OpenAI Codex',
      planName: 'ChatGPT Pro',
      source: 'usage-endpoint',
      updatedAt: NOW,
    })
    // Only normalized rows leave the Host: no token, refresh token or account id.
    expect(JSON.stringify(report)).not.toMatch(/codex-access-token|codex-refresh-token|account-1/u)
  })

  // The no-renewal rule (ADR 0091): a usage read never refreshes a stored sign-in.
  it('reports an expired sign-in without sending it or touching auth.json', async () => {
    const usage = await harness(codexSignIn(NOW - 1))
    const before = await fs.stat(usage.authPath)
    const contents = await fs.readFile(usage.authPath, 'utf8')

    await expect(usage.read('openai-codex', true)).resolves.toMatchObject({
      windows: [],
      problem: { kind: 'sign-in-expired' },
    })
    expect(usage.fetch).not.toHaveBeenCalled()
    expect(await fs.readFile(usage.authPath, 'utf8')).toBe(contents)
    expect((await fs.stat(usage.authPath)).mtimeMs).toBe(before.mtimeMs)
  })

  it('reads a 401 as an expired sign-in, asks nothing else, and holds the refused token', async () => {
    const usage = await harness(codexSignIn())
    usage.answer(new Response('{"error":{"type":"token_expired"}}', { status: 401 }))

    await expect(usage.read('openai-codex')).resolves.toMatchObject({
      problem: { kind: 'sign-in-expired' },
    })
    expect(usage.fetch.mock.calls.map(([url]) => url)).toEqual([CODEX_USAGE_URL])

    // The refused token is not sent again, by the Summary's polls or by Refresh.
    usage.advance(TIME_UNIT.FIVE_MINUTES_MS)
    await expect(usage.read('openai-codex', true)).resolves.toMatchObject({
      problem: { kind: 'sign-in-expired' },
    })
    expect(usage.fetch).toHaveBeenCalledOnce()

    // A token Pi renews has another fingerprint, so it is read.
    await fs.writeFile(
      usage.authPath,
      JSON.stringify({ 'openai-codex': { ...codexSignIn()['openai-codex'], access: 'renewed' } }),
    )
    await expect(usage.read('openai-codex')).resolves.toMatchObject({ planName: 'ChatGPT Pro' })
    expect(usage.fetch).toHaveBeenCalledTimes(2)
  })

  it('reads OpenAI’s access-enforcement 401 as a sign-in that may not read usage', async () => {
    const usage = await harness(codexSignIn())
    usage.answer(
      new Response('{"error":{"type":"rejected_by_access_enforcement"}}', { status: 401 }),
    )
    await expect(usage.read('openai-codex')).resolves.toMatchObject({
      problem: { kind: 'not-allowed' },
    })
  })

  it('reuses a recent read: a minute for the Summary’s own reads, seconds for Refresh', async () => {
    const usage = await harness(codexSignIn())
    await usage.read('openai-codex')
    usage.advance(USAGE_REFRESH_FLOOR_MS - 1)
    await usage.read('openai-codex', true)
    expect(usage.fetch).toHaveBeenCalledOnce()

    usage.advance(1)
    await usage.read('openai-codex', true)
    expect(usage.fetch).toHaveBeenCalledTimes(2)

    usage.advance(USAGE_REREAD_AFTER_MS - 1)
    await usage.read('openai-codex')
    expect(usage.fetch).toHaveBeenCalledTimes(2)
    usage.advance(1)
    await usage.read('openai-codex')
    expect(usage.fetch).toHaveBeenCalledTimes(3)
  })

  it('shares one request among reads that arrive while it is in flight', async () => {
    const usage = await harness(codexSignIn())
    const [first, second] = await Promise.all([
      usage.read('openai-codex'),
      usage.read('openai-codex', true),
    ])
    expect(second).toEqual(first)
    expect(usage.fetch).toHaveBeenCalledOnce()
  })

  // One cooldown per credential after a 429 (ADR 0091): Refresh does not get past it.
  it('sends nothing with a credential until its 429 cooldown ends, keeping the last rows', async () => {
    const usage = await harness(codexSignIn())
    const first = await usage.read('openai-codex')
    usage.advance(USAGE_REREAD_AFTER_MS)
    usage.answer(rateLimited('120'))

    const limited = await usage.read('openai-codex')
    const retryAt = NOW + USAGE_REREAD_AFTER_MS + 2 * TIME_UNIT.ONE_MINUTE_MS
    expect(limited).toEqual({ ...first, problem: { kind: 'rate-limited', retryAt } })

    usage.advance(TIME_UNIT.ONE_MINUTE_MS)
    await expect(usage.read('openai-codex', true)).resolves.toMatchObject({
      problem: { kind: 'rate-limited', retryAt },
      updatedAt: NOW,
    })
    expect(usage.fetch).toHaveBeenCalledTimes(2)

    usage.advance(TIME_UNIT.ONE_MINUTE_MS)
    await expect(usage.read('openai-codex', true)).resolves.not.toHaveProperty('problem')
    expect(usage.fetch).toHaveBeenCalledTimes(3)
  })

  it('waits the provider’s cooldown when its 429 names no wait, and holds no new sign-in', async () => {
    const usage = await harness({
      anthropic: { type: 'oauth', access: CLAUDE_TOKEN, refresh: 'r', expires: NOW + 1e7 },
    })
    usage.answer(rateLimited())
    await expect(usage.read('anthropic')).resolves.toMatchObject({
      windows: [],
      problem: { kind: 'rate-limited', retryAt: NOW + CLAUDE_USAGE_COOLDOWN.fallbackMs },
    })
    const [url, init] = usage.fetch.mock.calls[0] ?? []
    expect(url).toBe(CLAUDE_USAGE_URL)
    expect(init).toMatchObject({
      redirect: 'error',
      headers: { Authorization: `Bearer ${CLAUDE_TOKEN}`, 'anthropic-beta': 'oauth-2025-04-20' },
    })

    // Signing in again gives a new credential, which the old one's cooldown does not hold.
    await fs.writeFile(
      usage.authPath,
      JSON.stringify({
        anthropic: { type: 'oauth', access: 'new-token', refresh: 'r', expires: NOW + 1e7 },
      }),
    )
    usage.answer(Response.json(CLAUDE_PRO_LEGACY_USAGE))
    await expect(usage.read('anthropic', true)).resolves.toMatchObject({
      planName: 'Claude subscription',
      windows: expect.arrayContaining([
        expect.objectContaining({ id: 'five-hour', usedPercent: 100 }),
      ]),
    })
    expect(usage.fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps the last rows, marked, when the provider fails or redirects', async () => {
    const usage = await harness(codexSignIn())
    const first = await usage.read('openai-codex')
    usage.advance(USAGE_REREAD_AFTER_MS)
    usage.answer(new Response('oops', { status: 503 }))
    await expect(usage.read('openai-codex')).resolves.toEqual({
      ...first,
      problem: { kind: 'unavailable' },
    })
    // `redirect: 'error'` makes fetch reject a redirect, so the bearer never follows it.
    usage.advance(USAGE_REREAD_AFTER_MS)
    usage.answer(new TypeError('fetch failed: unexpected redirect'))
    await expect(usage.read('openai-codex')).resolves.toEqual({
      ...first,
      problem: { kind: 'unavailable' },
    })
  })

  it('reads an Anthropic API key’s limits from the latest reply’s headers only', async () => {
    const usage = await harness({ anthropic: { type: 'api_key', key: 'sk-ant-key' } })
    await expect(usage.read('anthropic')).resolves.toMatchObject({
      source: 'response-headers',
      planName: 'API key',
      windows: [],
      updatedAt: null,
      problem: { kind: 'no-reply-yet' },
    })
    usage.responseUsage.note('openai', ANTHROPIC_API_KEY_REPLY_HEADERS, NOW - 1)
    usage.responseUsage.note('anthropic', ANTHROPIC_API_KEY_REPLY_HEADERS, NOW)

    const report = await usage.read('anthropic')
    expect(report).toMatchObject({ source: 'response-headers', updatedAt: NOW })
    expect(report?.windows.map((window) => window.id)).toEqual([
      'requests',
      'input-tokens',
      'output-tokens',
    ])
    expect(report).not.toHaveProperty('problem')
    expect(usage.fetch).not.toHaveBeenCalled()
  })

  it('sends an OpenRouter key to its key endpoint, and never runs a key command', async () => {
    const usage = await harness({ openrouter: { type: 'api_key', key: 'sk-or-key' } })
    usage.answer(Response.json(OPENROUTER_DAILY_LIMIT_KEY))
    await expect(usage.read('openrouter')).resolves.toMatchObject({
      providerName: 'OpenRouter',
      windows: [expect.objectContaining({ id: 'day', usedPercent: 80 }), expect.anything()],
    })
    expect(usage.fetch.mock.calls[0]).toEqual([
      OPENROUTER_KEY_URL,
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({ Authorization: 'Bearer sk-or-key' }),
      }),
    ])

    const command = await harness({ openrouter: { type: 'api_key', key: '!echo sk-or-key' } })
    await expect(command.read('openrouter')).resolves.toMatchObject({
      problem: { kind: 'key-command' },
    })
    expect(command.fetch).not.toHaveBeenCalled()
  })

  it('says signed out when there is no credential to read with', async () => {
    const usage = await harness({})
    await expect(usage.read('openai-codex')).resolves.toMatchObject({
      windows: [],
      updatedAt: null,
      problem: { kind: 'signed-out' },
    })
    expect(usage.fetch).not.toHaveBeenCalled()
  })
})
