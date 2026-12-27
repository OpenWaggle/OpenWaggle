/**
 * Calls into an extension's Memory provider (ADR 0097): each SDK promise inside Effect with an
 * `AbortSignal`, a timeout, and schema decoding of the answer container, failing as `unavailable`
 * when it throws, is too slow, or returns an unreadable shape. A write the provider refuses with
 * the SDK's `MemoryProviderRefusedError` fails as `MemoryProviderRefusal`, with the reason; any
 * other thrown message stays in the log.
 */
import type { MemoryProviderDefinition } from '@openwaggle/extension-sdk'
import {
  MEMORY_REFUSAL_REASON_MAX_LENGTH,
  memoryRefusalReason,
  plainRefusalReason,
} from '@openwaggle/extension-sdk/internal/memory-refusal'
import { type DecodingSchema, safeDecodeUnknown, Schema } from '@shared/schema'
import type { MemoryProviderStatusView } from '@shared/types/memory-providers'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import { scrubSecrets } from '../../domain/memory/note-secrets'
import { MemoryProviderError, MemoryProviderRefusal } from '../../ports/memory-provider'
import type { MemoryHostPinsShape } from '../../ports/memory-providers'

const logger = createLogger('memory')

const MS_PER_SECOND = 1000
const ELLIPSIS = '…'
const SENTENCE_END = /[.!?…。！？]$/u

export const listAnswerSchema = Schema.Struct({ notes: Schema.Array(Schema.Unknown) })

export const searchAnswerSchema = Schema.Struct({ results: Schema.Array(Schema.Unknown) })

export const saveAnswerSchema = Schema.Struct({
  note: Schema.Unknown,
  replaced: Schema.Array(Schema.String),
})

export const deleteAnswerSchema = Schema.Struct({ deleted: Schema.Array(Schema.String) })

const noteScopeSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('personal') }),
  Schema.Struct({ kind: Schema.Literal('project'), projectPath: Schema.String }),
])

export const sourceSessionAnswerSchema = Schema.Struct({
  notes: Schema.Array(Schema.Struct({ scope: noteScopeSchema, note: Schema.Unknown })),
})

export const statusAnswerSchema = Schema.Union([
  Schema.Struct({ state: Schema.Literal('ready') }),
  Schema.Struct({ state: Schema.Literal('needs-setup'), message: Schema.String }),
  Schema.Struct({ state: Schema.Literal('unavailable'), message: Schema.String }),
])

/** `setLoad` answers with nothing; whatever it resolves with is not read. */
export const unreadAnswerSchema = Schema.Unknown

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
  /** The schemes besides https its extension's manifest lets its note links use (Q53). */
  readonly openUrlSchemes?: readonly string[]
  readonly hostPins?: MemoryHostPinsShape
  /** Consecutive clean full listings each pinned raw note ID was missing from, by provider and scope. */
  readonly pinMisses: Map<string, Map<string, number>>
  readonly timeouts: ExtensionMemoryTimeouts
}

/** What was thrown, for the log. An extension can throw anything, even a value that throws when read. */
function messageOf(cause: unknown) {
  try {
    return cause instanceof Error ? cause.message : String(cause)
  } catch {
    return 'a value that cannot be read'
  }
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

/** A refusal's reason as one plain sentence line, without secrets, or null when nothing is left. */
function shownReason(reason: string) {
  const plain = scrubSecrets(plainRefusalReason(reason)).text.trim()
  if (plain === '') return null
  const characters = Array.from(plain)
  if (characters.length > MEMORY_REFUSAL_REASON_MAX_LENGTH) {
    const kept = characters.slice(0, MEMORY_REFUSAL_REASON_MAX_LENGTH - ELLIPSIS.length)
    return `${kept.join('')}${ELLIPSIS}`
  }
  return SENTENCE_END.test(plain) ? plain : `${plain}.`
}

function thrown(context: ExtensionMemoryContext, action: string, cause: unknown) {
  return new MemoryProviderError('unavailable', `${context.name} could not ${action}.`, { cause })
}

/** The provider's refusal of a write in its own words, or the general failure for anything else. */
function refusedOrThrown(context: ExtensionMemoryContext, action: string, cause: unknown) {
  const reason = shownReason(memoryRefusalReason(cause) ?? '')
  return reason === null
    ? thrown(context, action, cause)
    : new MemoryProviderRefusal(`${context.name} refused: ${reason}`, { cause })
}

/** A `save`, `delete` or `setLoad` call: `callProvider` that lets the provider refuse. */
export function callProviderWrite<A>(
  context: ExtensionMemoryContext,
  action: string,
  run: (signal: AbortSignal) => Promise<unknown>,
  answer: DecodingSchema<A>,
) {
  return callProvider(context, action, context.timeouts.writeMs, run, answer, refusedOrThrown)
}

export function callProvider<A>(
  context: ExtensionMemoryContext,
  action: string,
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<unknown>,
  answer: DecodingSchema<A>,
  failure: typeof thrown = thrown,
) {
  return Effect.tryPromise({
    try: async (signal) => run(signal),
    catch: (cause) => {
      logger.warn('A Memory provider failed', {
        providerKey: context.key,
        action,
        error: messageOf(cause),
      })
      return failure(context, action, cause)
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
