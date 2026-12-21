/**
 * Calls into an extension's Memory provider (ADR 0097): each SDK promise inside Effect with an
 * `AbortSignal` and a timeout, failing as `unavailable` when it throws or is too slow, so one
 * provider never holds up a Run or the others.
 */
import type { MemoryProviderDefinition } from '@openwaggle/extension-sdk'
import { type DecodingSchema, safeDecodeUnknown } from '@shared/schema'
import type { MemoryProviderStatusView } from '@shared/types/memory-providers'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import { MemoryProviderError } from '../../ports/memory-provider'
import type { MemoryHostPinsShape } from '../../ports/memory-providers'
import { statusAnswerSchema } from './extension-memory-results'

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
  /** Consecutive clean full listings each pinned raw note ID was missing from, by provider and scope. */
  readonly pinMisses: Map<string, Map<string, number>>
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

/** Logs by provider key, never by what the provider answered. */
function unreadable(context: ExtensionMemoryContext, action: string, issues: unknown) {
  logger.warn('A Memory provider gave an answer OpenWaggle cannot read', {
    providerKey: context.key,
    action,
    issues,
  })
  return Effect.fail(
    new MemoryProviderError(
      'unavailable',
      `${context.name} answered in a way OpenWaggle cannot read when it tried to ${action}.`,
    ),
  )
}

/**
 * One SDK call, failing as `unavailable` when it throws, is too slow (`timeoutMs`) or answers with
 * something `answer` does not decode, so a provider that resolves `undefined` is left out like one
 * that fails. The signal is aborted when the call fails or times out, so a provider that honours it
 * stops its work. A timed-out write may still complete in the provider.
 */
export function callProvider<A>(
  context: ExtensionMemoryContext,
  action: string,
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<unknown>,
  answer: DecodingSchema<A>,
) {
  return Effect.tryPromise({
    // `async` turns a synchronous throw and a non-promise answer into a rejection or a value.
    try: async (signal) => run(signal),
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
    Effect.flatMap((raw) => {
      const decoded = safeDecodeUnknown(answer, raw)
      return decoded.success
        ? Effect.succeed(decoded.data)
        : unreadable(context, action, decoded.issues)
    }),
  )
}

/** Whether the provider is ready; one that reports nothing is (ADR 0097). Never fails. */
export function providerStatus(context: ExtensionMemoryContext) {
  const { getStatus } = context.definition
  const ready: MemoryProviderStatusView = { state: 'ready' }
  if (getStatus === undefined) return Effect.succeed(ready)
  return callProvider(
    context,
    'report its status',
    context.timeouts.statusMs,
    () => getStatus(),
    statusAnswerSchema,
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
