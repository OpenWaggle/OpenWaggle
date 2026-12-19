import fs from 'node:fs/promises'
import path from 'node:path'
import type { Credential } from '@earendil-works/pi-ai'
import { TIME_UNIT } from '@shared/constants/time'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import { temporaryTestDirectory } from '../../../../../test-support/temporary-test-directory'
import { createAnthropicResponseUsage } from '../../anthropic-usage'
import { createUsageCooldowns } from '../../endpoint-usage-reader'
import {
  createProviderUsageReaders,
  createProviderUsageService,
} from '../../provider-usage-service-live'
import { piStoredUsageCredentials } from '../../usage-inputs'
import { CODEX_PRO_USAGE } from './provider-usage-responses'

export const NOW = Date.parse('2026-12-18T11:00:00Z')
export const CODEX_TOKEN = 'codex-access-token'
export const CLAUDE_TOKEN = 'claude-access-token'

type FetchArguments = [url: string, init: RequestInit]

/** The usage readers over a test `auth.json`, a set clock and answers queued for `fetch`. */
export async function usageHarness(auth: Readonly<Record<string, Credential>>) {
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
    noteReply: (providerId: string, headers: Readonly<Record<string, string>>, at: number) =>
      responseUsage.note(providerId, headers, at),
    answer: (...responses: (Response | Error)[]) => answers.push(...responses),
    advance: (ms: number) => {
      now += ms
    },
    read: (providerId: string, refresh = false) =>
      Effect.runPromise(service.read(providerId, refresh ? { refresh } : {})),
  }
}

export function codexSignIn(expires = NOW + TIME_UNIT.FOUR_HOURS_MS) {
  const credential: Credential = {
    type: 'oauth',
    access: CODEX_TOKEN,
    refresh: 'codex-refresh-token',
    expires,
    accountId: 'account-1',
  }
  return { 'openai-codex': credential }
}

export const rateLimited = (retryAfter?: string) =>
  new Response('{}', {
    status: 429,
    headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
  })
