/**
 * The `save_note` tool every agent sees, whichever Memory provider is active (#622 decision 22).
 * It validates its own arguments, stamps the note with its source Session and Environment, and
 * never rejects: a refused or failed save is a result the agent reads, so the reply goes on.
 * A save that would take the always-loaded notes past their limit fails with what the agent can do
 * about it (decision 16).
 * With `replaces` it corrects or merges notes, or without text removes them; `until` gives a note
 * an expiry (decision 23).
 *
 * In order: the arguments are decoded, where the note goes is checked (a destination that is not
 * running, read-only or does not keep the scope fails with that reason, before anyone is asked),
 * secrets are scrubbed from the note (decision 6), the
 * always-loaded limit is checked, and then, in a Run that read outside content or once the user
 * asked to approve every save, the change waits for the user (decision 15) with the scrubbed text.
 * They can decline it, edit a save's text (scrubbed and checked again) or approve it; an approved
 * note is confirmed by them. A removal goes through the same approval. After an approval the notes a
 * correction or removal names are read again, and one changed or deleted while the card waited
 * stops the change. Only then does the provider write, and `onWritten` hears it.
 */
import { NOTE_LOAD_KINDS, SAVE_NOTE_TOOL_NAME } from '@shared/constants/memory'
import * as Effect from 'effect/Effect'
import {
  formatNoteId,
  NOTE_DETAILS_MAX_LENGTH,
  NOTE_ID_RANDOM_BYTES,
  NOTE_TEXT_MAX_LENGTH,
  type Note,
  type NoteScope,
} from '../../domain/memory/note'
import { NOTE_REPLACES_MAX } from '../../domain/memory/note-arguments'
import type { OwnNoteWrite } from '../../domain/memory/note-changes'
import { scrubNoteForSaving } from '../../domain/memory/note-secrets'
import { createLogger } from '../../logger'
import type { AgentKernelMemoryTool } from '../../ports/agent-kernel-memory'
import type { EnvironmentIdentityShape } from '../../ports/environment-identity'
import {
  MemoryProviderRefusal,
  memoryRefusalOf,
  type MemoryProviderShape,
} from '../../ports/memory-provider'
import { findReplacedNotes } from './note-corrections'
import { decodeSaveNoteArguments } from './note-tool-providers'
import {
  chosenNoteToolProvider,
  type NoteToolProvider,
  withProviderParameter,
  writableProviders,
} from './note-tool-providers'
import { alwaysLoadedRefusal } from './note-tool-providers'
import type { NoteMutationApproval } from './note-mutation-approval'
import {
  answeredSave,
  notSaved,
  recheckAnsweredSave,
  removeNotesAfterApproval,
  savedResult,
} from './save-note-approval'

const logger = createLogger('memory')

const DESCRIPTION = `Save, correct or remove a note in the user's Personal notes in Memory, so their later Chats know it. A note is one short, lasting fact about the user: a preference, a correction, or where something of theirs lives ("Answers in Spanish", "The tax spreadsheet is in Documents/2026"). Save when the user asks you to remember something, states a lasting preference, or corrects you in a way that should last. Do not save what only matters to this conversation, guesses, or secrets such as passwords and keys. The user sees every save in the conversation and can undo it. Some changes wait for the user's approval, such as one after you read a web page; the result says whether they approved, edited or declined it. To correct or merge notes, save the new text with "replaces" naming the old notes' IDs; to remove notes the user wants forgotten, give "replaces" without text. Say a note was saved or removed only after this tool succeeds.`

const PARAMETERS = {
  type: 'object',
  properties: {
    text: {
      type: 'string',
      description:
        'The note, one line, written about the user ("Prefers metric units"). Leave it out to remove the notes in "replaces".',
      minLength: 1,
      maxLength: NOTE_TEXT_MAX_LENGTH,
    },
    details: {
      type: 'string',
      description: 'Optional longer detail the one line cannot hold.',
      maxLength: NOTE_DETAILS_MAX_LENGTH,
    },
    load: {
      type: 'string',
      enum: NOTE_LOAD_KINDS,
      description:
        '"always" (the default) puts the note at the start of every Chat. "on-demand" keeps it out of that list, for details that are rarely needed.',
    },
    until: {
      type: 'string',
      description:
        'Optional end for a note that clearly stops applying, such as a trip, a booking or a deadline: a date (2026-12-31) keeps it through that day, a date and time (2026-12-31T18:00) until then. After it the note is no longer loaded or found.',
    },
    replaces: {
      type: 'array',
      items: { type: 'string' },
      maxItems: NOTE_REPLACES_MAX,
      description:
        'IDs of notes this save corrects or merges; they are removed and their text is gone from the notes. Without text, the notes are removed and nothing is saved.',
    },
  },
  required: [],
  additionalProperties: false,
} as const satisfies AgentKernelMemoryTool['parameters']

export interface SaveNoteToolInput {
  readonly scope: NoteScope
  readonly sourceSessionId: string
  readonly provider: MemoryProviderShape
  readonly environment: EnvironmentIdentityShape
  /** The Memory page's always-loaded limit, in tokens. */
  readonly alwaysLoadedLimit: number
  /** Whether a change to the notes waits for the user, and their answer. */
  readonly approval: NoteMutationApproval
  readonly now?: () => number
  readonly randomBytes?: (length: number) => Uint8Array
  /** After each write, before the agent reads the result; never fails. */
  readonly onWritten?: (write: OwnNoteWrite) => Effect.Effect<void>
  /**
   * The Memory providers that are on (ADR 0097). With more than one that can be written to, the
   * tool takes `provider`; a save without it goes to the write destination.
   */
  readonly providers?: readonly NoteToolProvider[]
  /** The Run read text an extension's provider wrote, here why it refused (ADR 0088). */
  readonly onProviderNotesRead?: () => void
}

type DecodedSave = Extract<ReturnType<typeof decodeSaveNoteArguments>, { kind: 'save' }>

/** Saves the note, after the limit and the user's approval allow it. */
function saveAfterApproval(
  input: SaveNoteToolInput,
  decoded: DecodedSave,
  replaced: readonly Note[],
  now: number,
) {
  return Effect.gen(function* () {
    // Secrets never reach the provider, nor the approval card (decision 6).
    const scrubbed = scrubNoteForSaving({
      text: decoded.text,
      ...(decoded.details === undefined ? {} : { details: decoded.details }),
    })
    if (!scrubbed.ok) return notSaved(scrubbed.reason)
    const random = (input.randomBytes ?? defaultRandomBytes)(NOTE_ID_RANDOM_BYTES)
    const proposed: Note = {
      id: formatNoteId(now, random),
      environmentId: yield* input.environment.current(),
      text: scrubbed.content.text,
      ...(scrubbed.content.details === undefined ? {} : { details: scrubbed.content.details }),
      load: decoded.load,
      ...(decoded.expiresAt === undefined ? {} : { expiresAt: decoded.expiresAt }),
      sourceSessionId: input.sourceSessionId,
      createdAt: now,
      updatedAt: now,
      generatedBy: 'agent',
    }
    const overLimit = yield* alwaysLoadedRefusal(input, proposed, decoded.replaces, now)
    if (overLimit) return overLimit
    const decision = yield* Effect.promise(() =>
      input.approval.decide({
        kind: 'save',
        text: proposed.text,
        // The person confirms what is saved: the details too, not only the line.
        ...(proposed.details === undefined ? {} : { details: proposed.details }),
        replaces: replaced.map((old) => old.text),
      }),
    )
    const answer = answeredSave(
      {
        scope: input.scope,
        text: proposed.text,
        removedSecrets: scrubbed.removed,
        replaces: decoded.replaces,
      },
      decision,
    )
    if (!answer.ok) return answer.result
    const rechecked = yield* recheckAnsweredSave(
      { ...input, now: clock(input) },
      { answer, askedAt: now, expiresAt: decoded.expiresAt, replaced },
    )
    if (!rechecked.ok) return rechecked.result
    const { answeredAt } = rechecked
    const note: Note = {
      ...proposed,
      text: answer.text,
      createdAt: answeredAt,
      updatedAt: answeredAt,
      // The user wrote the text they edited (OKF `generated`).
      generatedBy: answer.edited ? 'user' : 'agent',
      ...(answer.confirmed ? { confirmedByUserAt: answeredAt } : {}),
    }
    // Other saves may fill the limit while a card waits, and an edit changes the note.
    if (answer.confirmed) {
      const answeredOverLimit = yield* alwaysLoadedRefusal(
        input,
        note,
        decoded.replaces,
        answeredAt,
      )
      if (answeredOverLimit) return answeredOverLimit
    }
    const receipt = yield* writeNote(input, decoded, note)
    const replacedIds = new Set<string>(receipt.replaced)
    const removed = rechecked.replaced.filter((old) => replacedIds.has(old.id))
    return savedResult(input.scope, receipt.note, removed, answer, receipt)
  })
}

/** Writes the note where the agent named, or the provider routes it, and reports the write. */
function writeNote(input: SaveNoteToolInput, decoded: DecodedSave, note: Note) {
  return Effect.gen(function* () {
    const receipt = yield* input.provider.save({
      scope: input.scope,
      note,
      newNote: true,
      ...(decoded.replaces.length === 0 ? {} : { replaces: decoded.replaces }),
      // Checked against the providers offered before anything was asked.
      ...(decoded.provider === undefined ? {} : { providerKey: decoded.provider }),
    })
    if (receipt.unremovedReasons !== undefined) input.onProviderNotesRead?.()
    if (input.onWritten) yield* input.onWritten({ saved: receipt.note, removed: receipt.replaced })
    return receipt
  })
}

function clock(input: SaveNoteToolInput) {
  return input.now ?? Date.now
}

/**
 * What the agent reads when a write failed: why, when it was refused, and otherwise only that
 * Memory is unavailable, as the rest may hold a path or an internal message.
 */
function failedWrite(input: SaveNoteToolInput, error: Error, action: 'saved' | 'removed') {
  if (error instanceof MemoryProviderRefusal) input.onProviderNotesRead?.()
  return notSaved(memoryRefusalOf(error) ?? 'Memory is unavailable right now.', action)
}

function saveNote(input: SaveNoteToolInput, args: unknown) {
  const now = clock(input)()
  const decoded = decodeSaveNoteArguments(args, now)
  if (!decoded.ok) return Effect.succeed(notSaved(decoded.reason))
  const chosen = chosenNoteToolProvider(
    writableProviders(input.providers, input.scope),
    decoded.kind === 'save' ? decoded.provider : undefined,
  )
  if (!chosen.ok) return Effect.succeed(notSaved(chosen.reason))
  const action = decoded.kind === 'remove' ? 'removed' : 'saved'
  return Effect.gen(function* () {
    // Before anything asks the user: they are never asked to approve a save that cannot happen.
    if (decoded.kind === 'save' && input.provider.checkSaveTarget !== undefined) {
      const target = yield* Effect.result(
        input.provider.checkSaveTarget({
          scope: input.scope,
          ...(chosen.providerKey === undefined ? {} : { providerKey: chosen.providerKey }),
          ...(decoded.replaces.length === 0 ? {} : { replaces: decoded.replaces }),
        }),
      )
      if (target._tag === 'Failure') return notSaved(target.failure.message)
    }
    const found = yield* findReplacedNotes(input.provider, input.scope, decoded.replaces)
    if (!found.ok) return notSaved(found.reason, action)
    if (decoded.kind === 'remove') {
      return yield* removeNotesAfterApproval({
        provider: input.provider,
        scope: input.scope,
        notes: found.notes,
        approval: input.approval,
        ...(input.onWritten ? { onWritten: input.onWritten } : {}),
        ...(input.onProviderNotesRead ? { onProviderNotesRead: input.onProviderNotesRead } : {}),
      })
    }
    return yield* saveAfterApproval(input, decoded, found.notes, now)
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn(`Notes could not be ${action}`, {
          sessionId: input.sourceSessionId,
          error: error.message,
        })
        return failedWrite(input, error, action)
      }),
    ),
  )
}

function defaultRandomBytes(length: number) {
  return crypto.getRandomValues(new Uint8Array(length))
}

export function createSaveNoteTool(input: SaveNoteToolInput) {
  const tool: AgentKernelMemoryTool = {
    name: SAVE_NOTE_TOOL_NAME,
    label: 'Save note',
    description: DESCRIPTION,
    promptSnippet: 'Save a lasting fact about the user to their Personal notes',
    parameters: withProviderParameter(
      PARAMETERS,
      writableProviders(input.providers, input.scope),
      'Where to save the note; leave it out to save where the user chose in Settings > Memory.',
    ),
    execute: (args) => Effect.runPromise(saveNote(input, args)),
  }
  return tool
}
