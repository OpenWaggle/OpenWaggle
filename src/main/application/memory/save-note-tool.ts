/**
 * The `save_note` tool every agent sees, whichever Memory provider is active (#622 decision 22).
 * It validates its own arguments, stamps the note with its source Session and Environment, and
 * never rejects: a refused or failed save is a result the agent reads, so the reply goes on.
 * A save that would take the always-loaded notes past their limit fails with what the agent can do
 * about it (decision 16).
 * With `replaces` it corrects or merges notes, or without text removes them; `until` gives a note
 * an expiry (decision 23).
 *
 * In order: the arguments are decoded, secrets are scrubbed from the note (decision 6), the
 * always-loaded limit is checked, and then, in a Run that read outside content or once the user
 * asked to approve every save, the change waits for the user (decision 15) with the scrubbed text.
 * They can decline it, edit a save's text (scrubbed and checked again) or approve it; an approved
 * note is confirmed by them. A removal goes through the same approval. Only then does the
 * provider write, and `onWritten` hears it.
 */
import { safeDecodeUnknown, Schema } from '@shared/schema'
import { NOTE_LOAD_KINDS, SAVE_NOTE_TOOL_NAME } from '@shared/constants/memory'
import * as Effect from 'effect/Effect'
import {
  type AlwaysLoadedSaveCheck,
  checkAlwaysLoadedSave,
} from '../../domain/memory/always-loaded-limit'
import {
  formatNoteId,
  NOTE_DETAILS_MAX_LENGTH,
  NOTE_ID_RANDOM_BYTES,
  NOTE_TEXT_MAX_LENGTH,
  type Note,
  type NoteId,
  type NoteScope,
  normalizeNoteDetails,
  normalizeNoteText,
} from '../../domain/memory/note'
import {
  NOTE_REPLACES_MAX,
  normalizeReplacedNoteIds,
  parseNoteUntil,
} from '../../domain/memory/note-arguments'
import type { OwnNoteWrite } from '../../domain/memory/note-changes'
import { scrubNoteForSaving } from '../../domain/memory/note-secrets'
import { notesInEffect } from '../../domain/memory/notes-in-effect'
import { createLogger } from '../../logger'
import type {
  AgentKernelMemoryTool,
  AgentKernelMemoryToolResult,
} from '../../ports/agent-kernel-memory'
import type { EnvironmentIdentityShape } from '../../ports/environment-identity'
import type { MemoryProviderShape } from '../../ports/memory-provider'
import { findReplacedNotes } from './note-corrections'
import type { NoteMutationApproval } from './note-mutation-approval'
import { answeredSave, notSaved, removeNotesAfterApproval, savedResult } from './save-note-approval'

const logger = createLogger('memory')

const saveNoteArgumentsSchema = Schema.Struct({
  text: Schema.optionalKey(Schema.String),
  details: Schema.optionalKey(Schema.String),
  load: Schema.optionalKey(Schema.Literals(NOTE_LOAD_KINDS)),
  until: Schema.optionalKey(Schema.String),
  replaces: Schema.optionalKey(Schema.Array(Schema.String)),
})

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
  /** Settings > Memory's always-loaded limit, in tokens. */
  readonly alwaysLoadedLimit: number
  /** Whether a change to the notes waits for the user, and their answer. */
  readonly approval: NoteMutationApproval
  readonly now?: () => number
  readonly randomBytes?: (length: number) => Uint8Array
  /** After each write, before the agent reads the result; never fails. */
  readonly onWritten?: (write: OwnNoteWrite) => Effect.Effect<void>
}

/** A full always-loaded set: the agent can shorten, merge or demote the note, and try again. */
function overLimit(check: Extract<AlwaysLoadedSaveCheck, { fits: false }>) {
  const result: AgentKernelMemoryToolResult = {
    text: `The note was not saved: always-loaded notes would take about ${check.neededTokens} tokens, over their limit of ${check.limitTokens} (they take ${check.currentTokens} now). Shorten the note, merge it into a note already saved, or save it with load "on-demand" so search_notes finds it when needed. No note was changed.`,
    details: null,
    isError: true,
  }
  return result
}

/**
 * Whether `note` fits the always-loaded limit of its scope, without the notes it replaces; an
 * on-demand note always does.
 */
function checkLimit(
  input: SaveNoteToolInput,
  note: Note,
  replaces: readonly NoteId[],
  now: number,
) {
  if (note.load !== 'always') return Effect.succeed<AlwaysLoadedSaveCheck>({ fits: true })
  return input.provider.list({ scope: input.scope, load: 'always' }).pipe(
    Effect.map(({ notes }) =>
      checkAlwaysLoadedSave({
        alwaysLoaded: notesInEffect(notes, now),
        note,
        replaces,
        limitTokens: input.alwaysLoadedLimit,
      }),
    ),
  )
}

type SaveNoteArguments = typeof saveNoteArgumentsSchema.Type

/** A save without text removes the notes it replaces; a save with text adds one note. */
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
    text: text.text,
    ...(details.text === undefined ? {} : { details: details.text }),
    load: data.load ?? 'always',
    ...(until === undefined ? {} : { expiresAt: until.value }),
    replaces: replaces.value,
  } as const
}

function decodeArguments(args: unknown, now: number) {
  const decoded = safeDecodeUnknown(saveNoteArgumentsSchema, args)
  if (!decoded.success) {
    return { ok: false, reason: `Invalid arguments: ${decoded.issues.join('; ')}.` } as const
  }
  const { text } = decoded.data
  return !text?.trim() ? decodeRemoval(decoded.data) : decodeSave({ ...decoded.data, text }, now)
}

type DecodedSave = Extract<ReturnType<typeof decodeArguments>, { kind: 'save' }>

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
    const limit = yield* checkLimit(input, proposed, decoded.replaces, now)
    if (!limit.fits) return overLimit(limit)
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
    const note: Note = {
      ...proposed,
      text: answer.text,
      // The user wrote the text they edited (OKF `generated`).
      generatedBy: answer.edited ? 'user' : 'agent',
      ...(answer.confirmed ? { confirmedByUserAt: now } : {}),
    }
    // A card waits on the user: other saves may fill the limit meanwhile, and an edit changes the
    // note. Only a go-ahead, which never waited, keeps the first check.
    if (answer.confirmed) {
      const answeredLimit = yield* checkLimit(input, note, decoded.replaces, now)
      if (!answeredLimit.fits) return overLimit(answeredLimit)
    }
    const receipt = yield* input.provider.save({
      scope: input.scope,
      note,
      ...(decoded.replaces.length === 0 ? {} : { replaces: decoded.replaces }),
    })
    if (input.onWritten) yield* input.onWritten({ saved: receipt.note, removed: receipt.replaced })
    const replacedIds = new Set<string>(receipt.replaced)
    const removed = replaced.filter((old) => replacedIds.has(old.id))
    return savedResult(input.scope, receipt.note, removed, answer)
  })
}

function saveNote(input: SaveNoteToolInput, args: unknown) {
  const now = (input.now ?? Date.now)()
  const decoded = decodeArguments(args, now)
  if (!decoded.ok) return Effect.succeed(notSaved(decoded.reason))
  const action = decoded.kind === 'remove' ? 'removed' : 'saved'
  return Effect.gen(function* () {
    const found = yield* findReplacedNotes(input.provider, input.scope, decoded.replaces)
    if (!found.ok) return notSaved(found.reason, action)
    if (decoded.kind === 'remove') {
      return yield* removeNotesAfterApproval({
        provider: input.provider,
        scope: input.scope,
        notes: found.notes,
        approval: input.approval,
        ...(input.onWritten ? { onWritten: input.onWritten } : {}),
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
        return notSaved('Memory is unavailable right now.', action)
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
    parameters: PARAMETERS,
    execute: (args) => Effect.runPromise(saveNote(input, args)),
  }
  return tool
}
