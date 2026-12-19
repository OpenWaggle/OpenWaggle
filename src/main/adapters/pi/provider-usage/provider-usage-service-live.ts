import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  type ProviderUsageReader,
  ProviderUsageService,
  type ProviderUsageServiceShape,
} from '../../../ports/provider-usage-service'
import { PiProviderAuthLive } from '../pi-provider-auth-service'
import {
  ANTHROPIC_PROVIDER_ID,
  type AnthropicResponseUsage,
  anthropicResponseUsage,
  createAnthropicResponseUsageReader,
  createClaudeUsageReader,
} from './anthropic-usage'
import { createCodexUsageReader } from './codex-usage'
import { createUsageCooldowns, type UsageCooldowns, type UsageFetch } from './endpoint-usage-reader'
import { createOpenRouterUsageReader } from './openrouter-usage'
import { type PiUsageCredentialSource, piStoredUsageCredentials } from './usage-inputs'

export interface ProviderUsageReadersInput {
  readonly credentials: PiUsageCredentialSource
  readonly fetch: UsageFetch
  readonly now: () => number
  readonly cooldowns: UsageCooldowns
  readonly responseUsage: AnthropicResponseUsage
}

/**
 * Anthropic reads its subscription's usage endpoint when Pi holds a Claude sign-in. An API key
 * has no usage endpoint, so its rows are the latest reply's rate-limit headers.
 */
function anthropicReader(input: ProviderUsageReadersInput) {
  const dependencies = { cooldowns: input.cooldowns, now: input.now }
  const subscription = createClaudeUsageReader(input, dependencies)
  const apiKey = createAnthropicResponseUsageReader(input.responseUsage)
  const reader: ProviderUsageReader = {
    providerId: ANTHROPIC_PROVIDER_ID,
    read: (options) =>
      input.credentials(ANTHROPIC_PROVIDER_ID)?.type === 'oauth'
        ? subscription.read(options)
        : apiKey.read(),
  }
  return reader
}

/**
 * One reader per provider OpenWaggle can read usage for (ADR 0091). Google is left out on
 * purpose: reading its quota outside its own clients has got accounts suspended. A provider
 * without a reader has no Usage section.
 */
export function createProviderUsageReaders(input: ProviderUsageReadersInput) {
  const dependencies = { cooldowns: input.cooldowns, now: input.now }
  const readers: readonly ProviderUsageReader[] = [
    createCodexUsageReader(input, dependencies),
    anthropicReader(input),
    createOpenRouterUsageReader(input, dependencies),
  ]
  return new Map(readers.map((reader) => [reader.providerId, reader]))
}

export function createProviderUsageService(readers: ReadonlyMap<string, ProviderUsageReader>) {
  const service: ProviderUsageServiceShape = {
    read: (providerId, options) => {
      const reader = readers.get(providerId)
      return reader ? Effect.promise(() => reader.read(options)) : Effect.succeed(null)
    },
  }
  return service
}

export const ProviderUsageServiceLive = Layer.sync(ProviderUsageService, () =>
  ProviderUsageService.of(
    createProviderUsageService(
      createProviderUsageReaders({
        credentials: piStoredUsageCredentials(),
        fetch: (url, init) => fetch(url, init),
        now: Date.now,
        cooldowns: createUsageCooldowns(),
        responseUsage: anthropicResponseUsage,
      }),
    ),
  ),
)

/** A provider account's API key writes, and the usage read of its allowance (ADR 0091). */
export const PiProviderAccountServicesLive = Layer.mergeAll(
  PiProviderAuthLive,
  ProviderUsageServiceLive,
)
