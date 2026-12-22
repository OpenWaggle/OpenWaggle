/**
 * The `search_notes` tool every Run that reads notes gets, whichever Memory provider is active
 * (#622 decisions 6 and 22). It searches the note sets the Run reads, on-demand notes included,
 * and returns each match's ID, text, load kind and source Session. The provider sees only the
 * words the agent chose, with any secret in them scrubbed (decision 6); the result then says what
 * kind of secret was removed, never its value. A Run that may not save gets only this tool, and its description says
 * what to do with something worth keeping instead. Never rejects: a failed search is a result.
 */
import { safeDecodeUnknown, Schema, SchemaCheck } from '@shared/schema'
import { SEARCH_NOTES_TOOL_NAME } from '@shared/constants/memory'
import type { FoundNote, SearchedNotesToolDetails } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import type { MemoryReadOnlyReason } from '../../domain/memory/memory-run-access'
import type { NoteScope } from '../../domain/memory/note'
import {
  describeRemovedSecrets,
  type NoteSecretKind,
  scrubSecrets,
} from '../../domain/memory/note-secrets'
import { isExtensionProviderNote } from '../../domain/memory/note-provider-ids'
import { notesInEffect } from '../../domain/memory/always-loaded-limit'
import { createLogger } from '../../logger'
import type {
  AgentKernelMemoryTool,
  AgentKernelMemoryToolResult,
} from '../../ports/agent-kernel-memory'
import type { MemoryProviderShape, NoteSearchResult } from '../../ports/memory-provider'
import {
  choosableProviders,
  chosenNoteToolProvider,
  type NoteToolProvider,
  providerNames,
  withProviderParameter,
} from './note-tool-providers'

const logger = createLogger('memory')

const QUERY_MAX_LENGTH = 200
const DEFAULT_RESULT_LIMIT = 10
const MAX_RESULT_LIMIT = 30

const searchNotesArgumentsSchema = Schema.Struct({
  query: Schema.String,
  limit: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.between(1, MAX_RESULT_LIMIT)),
    ),
  ),
  provider: Schema.optionalKey(Schema.String),
})

const DESCRIPTION = `Search your saved notes in Memory: short, lasting facts about the user saved from their earlier Sessions. The notes that are always loaded are already at the start of this conversation; search finds the on-demand ones too. Search when the user refers to something they told you before, or when a detail of theirs (where a document lives, an account, a preference) may be in their notes. Each match gives the note's ID, its text, whether it is always loaded or on demand, and the Session it was saved from.`

/** What a Run that may not save does with something worth keeping (#622 decision 4). */
const READ_ONLY_GUIDANCE: Readonly<Record<MemoryReadOnlyReason, string>> = {
  worker:
    'This Session is a Worker and cannot save notes: put anything worth keeping in your result, and your parent decides whether to save it.',
  'scheduled-task':
    'A Scheduled task started this Run, and it cannot save notes: name anything worth keeping in your reply, and the user can save it in their next message.',
  waggle:
    'This is a Waggle, and it cannot save notes: if asked to remember something, say you cannot during a Waggle and suggest saving it after the Waggle ends.',
  project:
    'Sessions in this project cannot save notes: if asked to remember something, say notes are not kept for this project.',
}

const PARAMETERS = {
  type: 'object',
  properties: {
    query: {
      type: 'string',
      description: 'The words to look for in the notes ("tax spreadsheet", "flight").',
      minLength: 1,
      maxLength: QUERY_MAX_LENGTH,
    },
    limit: {
      type: 'integer',
      description: `How many notes to return at most; ${DEFAULT_RESULT_LIMIT} when left out.`,
      minimum: 1,
      maximum: MAX_RESULT_LIMIT,
    },
  },
  required: ['query'],
  additionalProperties: false,
} as const satisfies AgentKernelMemoryTool['parameters']

export interface SearchNotesToolInput {
  /** The note sets the Run reads. */
  readonly reads: readonly NoteScope[]
  readonly provider: MemoryProviderShape
  /** Why the Run may not save, or absent when it may. */
  readonly readOnly?: MemoryReadOnlyReason
  /**
   * The Memory providers that are on, when the Run can reach more than one (ADR 0097): the tool
   * then takes `provider` and names each match's provider.
   */
  readonly providers?: readonly NoteToolProvider[]
  /**
   * Called when a result holds a note an extension's Memory provider keeps, which counts as
   * outside content for the Run (ADR 0088, ADR 0097).
   */
  readonly onProviderNotesRead?: () => void
  readonly now?: () => number
}

function foundNote(scope: NoteScope, result: NoteSearchResult) {
  const { note, passage } = result
  const found: FoundNote = {
    scope: scope.kind,
    noteId: note.id,
    text: note.text,
    load: note.load,
    ...(note.sourceSessionId === undefined ? {} : { sourceSessionId: note.sourceSessionId }),
    ...(note.providerKey === undefined ? {} : { providerKey: note.providerKey }),
    ...(note.readOnly ? { readOnly: true } : {}),
    ...(passage === undefined ? {} : { passage }),
  }
  return found
}

function sourceOf(note: FoundNote) {
  const source = note.sourceSessionId
    ? `saved from Session ${note.sourceSessionId}`
    : 'written by the user'
  return note.readOnly ? `${source}; read-only` : source
}

function foundLine(note: FoundNote, names: ReadonlyMap<string, string>) {
  const load = note.load === 'always' ? 'always loaded' : 'on demand'
  const name = note.providerKey === undefined ? undefined : names.get(note.providerKey)
  const where = name === undefined ? '' : `; in ${name}`
  const line = `- [${note.noteId}] ${note.text} (${load}; ${sourceOf(note)}${where})`
  if (note.passage === undefined) return line
  const quoted = note.passage.split('\n').map((passageLine) => `  > ${passageLine}`)
  return [line, ...quoted].join('\n')
}

function notSearched(reason: string) {
  const result: AgentKernelMemoryToolResult = {
    text: `The notes were not searched: ${reason} Carry on without them.`,
    details: null,
    isError: true,
  }
  return result
}

interface SearchScopesRequest {
  readonly query: string
  readonly limit: number
  readonly providerKey?: string
}

function searchScopes(input: SearchNotesToolInput, request: SearchScopesRequest) {
  const now = (input.now ?? Date.now)()
  const { query, limit, providerKey } = request
  return Effect.forEach(input.reads, (scope) =>
    input.provider
      .search({ scope, query, limit, ...(providerKey === undefined ? {} : { providerKey }) })
      .pipe(
        Effect.map(({ results, skipped }) => {
          const inEffect = new Set(
            notesInEffect(
              results.map((result) => result.note),
              now,
            ),
          )
          const notes = results
            .filter((result) => inEffect.has(result.note))
            .map((result) => foundNote(scope, result))
          return { notes, skipped: skipped ?? [] }
        }),
      ),
  ).pipe(
    Effect.map((perScope) => ({
      notes: perScope.flatMap((found) => found.notes).slice(0, limit),
      skipped: [...new Set(perScope.flatMap((found) => found.skipped.map((entry) => entry.name)))],
    })),
  )
}

function foundText(
  input: SearchNotesToolInput,
  query: string,
  found: { readonly notes: readonly FoundNote[]; readonly skipped: readonly string[] },
  removed: readonly NoteSecretKind[],
) {
  const names = providerNames(choosableProviders(input.providers, input.reads))
  const scrubNotice =
    removed.length === 0
      ? []
      : [
          `Removed from the search before it reached the notes: ${describeRemovedSecrets(removed)}. Notes never keep secrets, so search for what the note is about instead.`,
        ]
  const lines =
    found.notes.length === 0
      ? [`No saved note matches "${query}".`]
      : [`Notes that match "${query}":`, ...found.notes.map((note) => foundLine(note, names))]
  const skipped =
    found.skipped.length === 0
      ? []
      : [`Not searched, as it did not answer: ${found.skipped.join(', ')}.`]
  return [...scrubNotice, ...lines, ...skipped].join('\n')
}

function searchNotes(input: SearchNotesToolInput, args: unknown) {
  const decoded = safeDecodeUnknown(searchNotesArgumentsSchema, args)
  if (!decoded.success) {
    return Effect.succeed(notSearched(`Invalid arguments: ${decoded.issues.join('; ')}.`))
  }
  const words = decoded.data.query.replace(/\s+/g, ' ').trim()
  if (!words || words.length > QUERY_MAX_LENGTH) {
    return Effect.succeed(
      notSearched(`The query must be 1 to ${QUERY_MAX_LENGTH} characters of words to look for.`),
    )
  }
  const chosen = chosenNoteToolProvider(
    choosableProviders(input.providers, input.reads),
    decoded.data.provider,
  )
  if (!chosen.ok) return Effect.succeed(notSearched(chosen.reason))
  const scrubbed = scrubSecrets(words)
  const query = scrubbed.text
  const limit = decoded.data.limit ?? DEFAULT_RESULT_LIMIT
  return searchScopes(input, {
    query,
    limit,
    ...(chosen.providerKey === undefined ? {} : { providerKey: chosen.providerKey }),
  }).pipe(
    Effect.map((found) => {
      if (found.notes.some(isExtensionProviderNote)) input.onProviderNotesRead?.()
      const details: SearchedNotesToolDetails = {
        kind: 'searched',
        query,
        notes: found.notes,
        ...(scrubbed.removed.length === 0 ? {} : { removedSecrets: scrubbed.removed }),
      }
      const result: AgentKernelMemoryToolResult = {
        text: foundText(input, query, found, scrubbed.removed),
        details,
      }
      return result
    }),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('Notes could not be searched', { error: error.message })
        return notSearched('Memory is unavailable right now.')
      }),
    ),
  )
}

export function createSearchNotesTool(input: SearchNotesToolInput) {
  const tool: AgentKernelMemoryTool = {
    name: SEARCH_NOTES_TOOL_NAME,
    label: 'Search notes',
    description: input.readOnly
      ? `${DESCRIPTION} ${READ_ONLY_GUIDANCE[input.readOnly]}`
      : DESCRIPTION,
    promptSnippet: "Search the user's saved notes, on-demand ones included",
    parameters: withProviderParameter(
      PARAMETERS,
      choosableProviders(input.providers, input.reads),
      'Search only the notes this provider keeps; leave it out to search every one.',
    ),
    execute: (args) => Effect.runPromise(searchNotes(input, args)),
  }
  return tool
}
