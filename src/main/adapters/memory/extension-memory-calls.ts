/**
 * Calls into an extension's Memory provider (ADR 0097): each SDK promise inside Effect with an
 * `AbortSignal` and a timeout, failing as `unavailable` when it throws or is too slow, so one
 * provider never holds up a Run or the others.
 */
import type { MemoryProviderDefinition } from '@openwaggle/extension-sdk'
import type { MemoryProviderStatusView } from '@shared/types/memory-providers'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import { MemoryProviderError } from '../../ports/memory-provider'
import type { MemoryHostPinsShape } from '../../ports/memory-providers'

const logger = createLogger('memory')

const MS_PER_SECOND = 1000

/** 3 s to list, 5 s to search (ADR 0097); writes and the status get their own. */
export const EXTENSION_MEMORY_TIMEOUTS = {
  listMs: 3000,
  searchMs: 5000,
  writeMs: 10_000,
  statusMs: 2000,
} as const

export type ExtensionMemoryTimeouts = {
  readonly [K in keyof typeof EXTENSION_MEMORY_TIMEOUTS]: number
}

export interface ExtensionMemoryContext {
  readonly key: string
  readonly name: string
  readonly definition: MemoryProviderDefinition
  readonly hostPins?: MemoryHostPinsShape
  readonly timeouts: ExtensionMemoryTimeouts
}

function messageOf(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

function tooSlow(context: ExtensionMemoryContext, action: string, timeoutMs: number) {
  return Effect.sync(() =>
    logger.warn('A Memory provider was too slow', { providerKey: context.key, action, timeoutMs }),
  ).pipe(
    Effect.andThen(
      Effect.fail(
        new MemoryProviderError(
          'unavailable',
          `${context.name} did not ${action} within ${String(timeoutMs / MS_PER_SECOND)} seconds.`,
        ),
      ),
    ),
  )
}

/**
 * One SDK call, failing as `unavailable` when it throws or outlives `timeoutMs`; the signal is
 * aborted either way, so a provider that honours it stops its work.
 */
export function callProvider<T>(
  context: ExtensionMemoryContext,
  action: string,
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<T>,
) {
  return Effect.tryPromise({
    try: (signal) => run(signal),
    catch: (cause) => {
      logger.warn('A Memory provider failed', {
        providerKey: context.key,
        action,
        error: messageOf(cause),
      })
      return new MemoryProviderError('unavailable', `${context.name} could not ${action}.`, {
        cause,
      })
    },
  }).pipe(
    Effect.timeoutOrElse({
      duration: timeoutMs,
      orElse: () => tooSlow(context, action, timeoutMs),
    }),
  )
}

/** Whether the provider is ready; one that reports nothing is (ADR 0097). Never fails. */
export function providerStatus(context: ExtensionMemoryContext) {
  const { getStatus } = context.definition
  const ready: MemoryProviderStatusView = { state: 'ready' }
  if (getStatus === undefined) return Effect.succeed(ready)
  return callProvider(context, 'report its status', context.timeouts.statusMs, () =>
    getStatus(),
  ).pipe(
    Effect.map((status) => {
      const view: MemoryProviderStatusView = status
      return view
    }),
    Effect.catch((error) =>
      Effect.succeed<MemoryProviderStatusView>({ state: 'unavailable', message: error.message }),
    ),
  )
}
