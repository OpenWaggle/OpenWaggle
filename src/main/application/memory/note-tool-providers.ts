/**
 * The note tools' `provider` parameter (ADR 0097) and `save_note` argument decoding.
 */
import { NOTE_LOAD_KINDS } from '@shared/constants/memory'
import { safeDecodeUnknown, Schema } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import {
  type AlwaysLoadedSaveCheck,
  checkAlwaysLoadedSave,
  notesInEffect,
} from '../../domain/memory/always-loaded-limit'
import {
  type Note,
  type NoteId,
  type NoteScope,
  normalizeNoteDetails,
  normalizeNoteText,
} from '../../domain/memory/note'
import { normalizeReplacedNoteIds, parseNoteUntil } from '../../domain/memory/note-arguments'
import { createLogger } from '../../logger'
import type {
  AgentKernelMemoryTool,
  AgentKernelMemoryToolResult,
} from '../../ports/agent-kernel-memory'
import type { MemoryProviderShape } from '../../ports/memory-provider'
import { MemoryProviderDirectory } from '../../ports/memory-providers'

const logger = createLogger('memory')

/** A provider as the note tools name it. */
export interface NoteToolProvider {
  readonly key: string
  readonly name: string
  readonly readOnly: boolean
  readonly scopes: readonly NoteScope['kind'][]
}

/** The providers that keep one of `reads`, when there is more than one; else none. */
export function choosableProviders(
  providers: readonly NoteToolProvider[] | undefined,
  reads: readonly NoteScope[],
) {
  const reachable = (providers ?? []).filter((provider) =>
    reads.some((scope) => provider.scopes.includes(scope.kind)),
  )
  return reachable.length > 1 ? reachable : []
}

/** `parameters` with `provider` naming each of `providers`; as they are when there is no choice. */
export function withProviderParameter(
  parameters: AgentKernelMemoryTool['parameters'],
  providers: readonly NoteToolProvider[],
  purpose: string,
) {
  if (providers.length === 0) return parameters
  const withProvider: AgentKernelMemoryTool['parameters'] = {
    ...parameters,
    properties: { ...parameters.properties, provider: providerParameter(providers, purpose) },
  }
  return withProvider
}

function providerParameter(providers: readonly NoteToolProvider[], purpose: string) {
  const named = providers
    .map(
      (provider) => `"${provider.key}" (${provider.name}${provider.readOnly ? ', read-only' : ''})`,
    )
    .join(', ')
  return {
    type: 'string',
    enum: providers.map((provider) => provider.key),
    description: `${purpose} One of: ${named}.`,
  } as const
}

/** The provider's name for a result line, when several are on. */
export function providerNames(providers: readonly NoteToolProvider[]) {
  return new Map(providers.map((provider) => [provider.key, provider.name]))
}

/** The providers a save may name: more than one that can be written to, or none. */
export function writableProviders(
  providers: readonly NoteToolProvider[] | undefined,
  scope: NoteScope,
) {
  const writable = choosableProviders(providers, [scope]).filter((provider) => !provider.readOnly)
  return writable.length > 1 ? writable : []
}

/** The provider the agent named, checked against `offered`, or why it cannot be used. */
export function chosenNoteToolProvider(
  offered: readonly NoteToolProvider[],
  named: string | undefined,
) {
  if (named === undefined) return { ok: true, providerKey: undefined } as const
  if (offered.some((provider) => provider.key === named)) {
    return { ok: true, providerKey: named } as const
  }
  return {
    ok: false,
    reason:
      offered.length === 0
        ? 'There is only one place for notes here, so leave "provider" out.'
        : `"provider" must be one of ${offered.map((provider) => provider.key).join(', ')}.`,
  } as const
}

/** The providers that are on, for the note tools; none when unknown or unreadable. */
export function loadNoteToolProviders() {
  return Effect.gen(function* () {
    const directory = yield* Effect.serviceOption(MemoryProviderDirectory)
    if (Option.isNone(directory)) return undefined
    return yield* directory.value.enabled().pipe(
      Effect.map((providers) =>
        providers.map(({ key, name, readOnly, scopes }) => {
          const provider: NoteToolProvider = { key, name, readOnly, scopes }
          return provider
        }),
      ),
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.warn('The Memory providers that are on could not be read', {
            error: error.message,
          })
          return undefined
        }),
      ),
    )
  })
}

const saveNoteArgumentsSchema = Schema.Struct({
  text: Schema.optionalKey(Schema.String),
  details: Schema.optionalKey(Schema.String),
  load: Schema.optionalKey(Schema.Literals(NOTE_LOAD_KINDS)),
  until: Schema.optionalKey(Schema.String),
  replaces: Schema.optionalKey(Schema.Array(Schema.String)),
  provider: Schema.optionalKey(Schema.String),
})

type SaveNoteArguments = typeof saveNoteArgumentsSchema.Type

function decodeRemoval(data: SaveNoteArguments) {
  const replaces = normalizeReplacedNoteIds(data.replaces ?? [])
  if (!replaces.ok) return { ok: false, reason: replaces.reason } as const
  if (replaces.value.length === 0) {
    return { ok: false, reason: 'The note text is empty.' } as const
  }
  return { ok: true, kind: 'remove', replaces: replaces.value } as const
}

function decodeSave(data: SaveNoteArguments & { readonly text: string }, now: number) {
  const text = normalizeNoteText(data.text)
  if (!text.ok) return { ok: false, reason: text.reason } as const
  const details = normalizeNoteDetails(data.details)
  if (!details.ok) return { ok: false, reason: details.reason } as const
  const until = data.until === undefined ? undefined : parseNoteUntil(data.until, now)
  if (until?.ok === false) return { ok: false, reason: until.reason } as const
  const replaces = normalizeReplacedNoteIds(data.replaces ?? [])
  if (!replaces.ok) return { ok: false, reason: replaces.reason } as const
  return {
    ok: true,
    kind: 'save',
    ...(data.provider === undefined ? {} : { provider: data.provider }),
    text: text.text,
    ...(details.text === undefined ? {} : { details: details.text }),
    load: data.load ?? 'always',
    ...(until === undefined ? {} : { expiresAt: until.value }),
    replaces: replaces.value,
  } as const
}

export function decodeSaveNoteArguments(args: unknown, now: number) {
  const decoded = safeDecodeUnknown(saveNoteArgumentsSchema, args)
  if (!decoded.success) {
    return { ok: false, reason: `Invalid arguments: ${decoded.issues.join('; ')}.` } as const
  }
  const { text } = decoded.data
  return !text?.trim() ? decodeRemoval(decoded.data) : decodeSave({ ...decoded.data, text }, now)
}

function overLimit(check: Extract<AlwaysLoadedSaveCheck, { fits: false }>) {
  const result: AgentKernelMemoryToolResult = {
    text: `The note was not saved: always-loaded notes would take about ${check.neededTokens} tokens, over their limit of ${check.limitTokens} (they take ${check.currentTokens} now). Shorten the note, merge it into a note already saved, or save it with load "on-demand" so search_notes finds it when needed. No note was changed.`,
    details: null,
    isError: true,
  }
  return result
}

export function alwaysLoadedRefusal(
  input: {
    readonly provider: MemoryProviderShape
    readonly scope: NoteScope
    readonly alwaysLoadedLimit: number
  },
  note: Note,
  replaces: readonly NoteId[],
  now: number,
) {
  if (note.load !== 'always') return Effect.succeed(null)
  return input.provider.list({ scope: input.scope, load: 'always' }).pipe(
    Effect.map(({ notes }) => {
      const check = checkAlwaysLoadedSave({
        alwaysLoaded: notesInEffect(notes, now),
        note,
        replaces,
        limitTokens: input.alwaysLoadedLimit,
      })
      return check.fits ? null : overLimit(check)
    }),
  )
}
