/**
 * Memory for one Run (#622): the always-loaded notes for the opening of the Session, the note
 * tools, by the rules of the Run's Session kind and who started the Run, and the update for notes
 * changed since the Session was shown them (decision 3). A failure to read notes never blocks the
 * reply: the Run carries on without them and the opening says they are unavailable.
 */
import type { SessionDetail } from '@shared/types/session'
import type { Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { selectAlwaysLoaded } from '../../domain/memory/always-loaded-limit'
import { memoryOpeningText } from '../../domain/memory/always-loaded-limit'
import type { MemoryRunAccess } from '../../domain/memory/memory-run-access'
import type { NoteScope } from '../../domain/memory/note'
import type { ScopedNote } from '../../domain/memory/note-changes'
import { isExtensionProviderNote } from '../../domain/memory/note-provider-ids'
import { notesInEffect } from '../../domain/memory/always-loaded-limit'
import { createLogger } from '../../logger'
import type {
  AgentKernelMemoryOpening,
  AgentKernelRunMemory,
  MemoryOpeningSetCount,
} from '../../ports/agent-kernel-memory'
import {
  EnvironmentIdentity,
  type EnvironmentIdentityShape,
} from '../../ports/environment-identity'
import { MemoryActivityLog, type MemoryActivityLogShape } from '../../ports/memory-activity-log'
import { MemoryProvider, type MemoryProviderShape } from '../../ports/memory-provider'
import { ReplacedNotesStore, type ReplacedNotesStoreShape } from '../../ports/replaced-notes-store'
import { SeenNotesStore, type SeenNotesStoreShape } from '../../ports/seen-notes-store'
import { type NoteMutationApproval, UNASKABLE_NOTE_APPROVAL } from './note-mutation-approval'
import type { OwnNoteWrite } from '../../domain/memory/note-changes'
import { recordMemoryActivityIn } from './memory-activity'
import { prepareNoteUpdates, type RunNoteUpdates, recordOwnNoteWrite } from './note-updates'
import { createSaveNoteTool } from './save-note-tool'
import { loadNoteToolProviders, type NoteToolProvider } from './note-tool-providers'
import { runMemoryAccess } from './run-memory-access'
import { createSearchNotesTool } from './search-notes-tool'
import { inSessionProject, withSessionProject } from './run-memory-access'

const logger = createLogger('memory')

/** The settings the Memory page keeps for these rules. */
export type RunMemorySettings = Pick<
  Settings,
  'memoryInChats' | 'memoryPersonalNotesInProjects' | 'memoryAlwaysLoadedLimit' | 'memoryByProject'
>

export interface PrepareRunMemoryInput {
  readonly settings: RunMemorySettings
  readonly session: Pick<SessionDetail, 'id' | 'projectPath' | 'chatFolderPath'>
  /** The Run's Session is a Worker. */
  readonly worker: boolean
  /** A Scheduled task started the Run, a Heartbeat included. */
  readonly scheduledTask: boolean
  /** The Run is a Waggle. */
  readonly waggle?: true
  /** The Session's Agent definition says `memory: false`. */
  readonly agentMemoryOff?: true
  readonly provider: MemoryProviderShape
  readonly environment: EnvironmentIdentityShape
  /** What each Session was shown of its notes; without it the Run gets no live updates. */
  readonly seenNotes?: SeenNotesStoreShape
  /** Whether a note mutation waits for the user's approval in this Run (decision 15). */
  readonly approval: NoteMutationApproval
  /** The Memory page's local counts; without it the Run's saves are not counted. */
  readonly activity?: MemoryActivityLogShape
  /** The notes corrections replaced; without it their save rows read as undone. */
  readonly replacedNotes?: ReplacedNotesStoreShape
  /** The Memory providers that are on; with more than one, the note tools take `provider`. */
  readonly providers?: readonly NoteToolProvider[]
  /**
   * Notes from an extension's Memory provider reached the Run (in its opening or a search): the
   * Run has read outside content (ADR 0088, ADR 0097).
   */
  readonly onProviderNotesRead?: () => void
  readonly now?: () => number
}

/**
 * The notes of every set the Run reads that the Session would open with now: always loaded, in
 * effect, and within the limit. Updates compare these, so a note left out by the limit or expired
 * is never reported as added.
 */
type LoadedNotes =
  | {
      readonly kind: 'loaded'
      readonly notes: readonly ScopedNote[]
      readonly sets: readonly MemoryOpeningSetCount[]
    }
  | { readonly kind: 'unavailable'; readonly reason: string }

/** The always-loaded notes of one set that fit the limit, in order, and how many it left out. */
function loadSet(input: PrepareRunMemoryInput, scope: NoteScope) {
  return input.provider.list({ scope, load: 'always' }).pipe(
    Effect.map(({ notes }) => {
      const now = (input.now ?? Date.now)()
      const selection = selectAlwaysLoaded(
        notesInEffect(notes, now),
        input.settings.memoryAlwaysLoadedLimit,
      )
      const count: MemoryOpeningSetCount = {
        scope: scope.kind,
        loaded: selection.loaded.length,
        overLimit: selection.overLimit,
      }
      return {
        notes: selection.loaded.map((note) => ({ scope, note }) satisfies ScopedNote),
        count,
      }
    }),
  )
}

function loadNotes(input: PrepareRunMemoryInput, reads: MemoryRunAccess['reads']) {
  return Effect.forEach(reads, (scope) => loadSet(input, scope)).pipe(
    Effect.map((sets) => {
      const loaded: LoadedNotes = {
        kind: 'loaded',
        notes: sets.flatMap((set) => set.notes),
        sets: sets.map((set) => set.count),
      }
      return loaded
    }),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('Notes could not be loaded for a Run', {
          sessionId: input.session.id,
          error: error.message,
        })
        const loaded: LoadedNotes = { kind: 'unavailable', reason: error.message }
        return loaded
      }),
    ),
  )
}

function openingOf(loaded: LoadedNotes) {
  if (loaded.kind !== 'loaded') return loaded satisfies AgentKernelMemoryOpening
  // Only Personal notes can be read until Project notes and their opening arrive (stage 7).
  const personal = loaded.notes.flatMap(({ scope, note }) =>
    scope.kind === 'personal' ? [note] : [],
  )
  const opening: AgentKernelMemoryOpening = {
    kind: 'loaded',
    text: memoryOpeningText(personal),
    sets: loaded.sets,
    notes: personal.map((note) => ({ scope: 'personal', noteId: note.id, text: note.text })),
  }
  return opening
}

/** The update for notes changed since the Session was shown them; none when they could not load. */
function noteUpdatesFor(input: PrepareRunMemoryInput, loaded: LoadedNotes) {
  const none: RunNoteUpdates = { pendingUpdates: [] }
  if (loaded.kind !== 'loaded' || !input.seenNotes) return Effect.succeed(none)
  return prepareNoteUpdates({
    sessionId: input.session.id,
    current: loaded.notes,
    store: input.seenNotes,
  })
}

/** Records a correction's replaced notes; a failure only makes their rows read as undone. */
function recordReplacedNotes(store: ReplacedNotesStoreShape, removed: readonly string[]) {
  return store.add(removed).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        logger.warn('The notes a correction replaced could not be recorded', {
          error: error.message,
        }),
      ),
    ),
  )
}

function noteTools(input: PrepareRunMemoryInput, access: MemoryRunAccess) {
  const search = createSearchNotesTool({
    reads: access.reads,
    provider: input.provider,
    ...(input.providers ? { providers: input.providers } : {}),
    ...(input.onProviderNotesRead ? { onProviderNotesRead: input.onProviderNotesRead } : {}),
    ...(input.now ? { now: input.now } : {}),
    ...(access.savesTo === null ? { readOnly: access.readOnly } : {}),
  })
  if (access.savesTo === null) return [search]
  const savesTo = access.savesTo
  const { seenNotes, activity, replacedNotes } = input
  const onWritten = (write: OwnNoteWrite) =>
    Effect.all(
      [
        seenNotes ? recordOwnNoteWrite(seenNotes, input.session.id, savesTo, write) : Effect.void,
        // The Memory page counts the agent's saves, corrections included (decision 18).
        activity && write.saved
          ? recordMemoryActivityIn(activity, 'saved', [write.saved.id], write.saved.updatedAt)
          : Effect.void,
        // A correction's old notes are replaced, not undone, wherever their save rows are.
        replacedNotes && write.saved
          ? recordReplacedNotes(replacedNotes, write.removed)
          : Effect.void,
      ],
      { discard: true },
    )
  return [
    createSaveNoteTool({
      scope: savesTo,
      sourceSessionId: input.session.id,
      provider: input.provider,
      environment: input.environment,
      alwaysLoadedLimit: input.settings.memoryAlwaysLoadedLimit,
      approval: input.approval,
      ...(input.providers ? { providers: input.providers } : {}),
      ...(input.now ? { now: input.now } : {}),
      ...(seenNotes || activity || replacedNotes ? { onWritten } : {}),
      ...(input.onProviderNotesRead ? { onProviderNotesRead: input.onProviderNotesRead } : {}),
    }),
    search,
  ]
}

/** The Run's Memory, or undefined when the Run gets none. Never fails. */
export function prepareRunMemory(given: PrepareRunMemoryInput) {
  return Effect.gen(function* () {
    // Every operation of the Run says which project it is for (ADR 0097).
    const input: PrepareRunMemoryInput = {
      ...given,
      provider: withSessionProject(given.provider, given.session.projectPath),
    }
    const access = runMemoryAccess(input)
    if (!access) return undefined
    const loaded = yield* loadNotes(input, access.reads)
    if (
      loaded.kind === 'loaded' &&
      loaded.notes.some(({ note }) => isExtensionProviderNote(note))
    ) {
      input.onProviderNotesRead?.()
    }
    const updates = yield* noteUpdatesFor(input, loaded)
    const memory: AgentKernelRunMemory = {
      opening: openingOf(loaded),
      tools: noteTools(input, access),
      ...updates,
    }
    return memory
  })
}

/**
 * A Waggle's Memory, as kernel input: it reads what its Session reads and never saves (#622
 * decision 4).
 */
export function waggleRunMemory(
  settings: RunMemorySettings,
  session: PrepareRunMemoryInput['session'],
  agentMemoryOff: boolean,
) {
  return loadRunMemory({
    settings,
    session,
    worker: false,
    scheduledTask: false,
    waggle: true,
    // A Waggle saves nothing, so nothing waits for an approval.
    approval: UNASKABLE_NOTE_APPROVAL,
    ...(agentMemoryOff ? { agentMemoryOff: true } : {}),
  }).pipe(Effect.map((memory) => (memory ? { memory } : {})))
}

/**
 * The Run's Memory from the Host's Memory provider and Environment identity; none when the
 * runtime provides either not.
 */
export function loadRunMemory(
  input: Omit<
    PrepareRunMemoryInput,
    'provider' | 'environment' | 'seenNotes' | 'activity' | 'replacedNotes' | 'providers'
  >,
) {
  return Effect.gen(function* () {
    if (!runMemoryAccess(input)) return undefined
    const provider = yield* Effect.serviceOption(MemoryProvider)
    const environment = yield* Effect.serviceOption(EnvironmentIdentity)
    const seenNotes = yield* Effect.serviceOption(SeenNotesStore)
    const activity = yield* Effect.serviceOption(MemoryActivityLog)
    const replacedNotes = yield* Effect.serviceOption(ReplacedNotesStore)
    if (Option.isNone(provider) || Option.isNone(environment)) return undefined
    const providers = yield* inSessionProject(input.session.projectPath, loadNoteToolProviders())
    return yield* prepareRunMemory({
      ...input,
      provider: provider.value,
      environment: environment.value,
      ...(Option.isSome(seenNotes) ? { seenNotes: seenNotes.value } : {}),
      ...(Option.isSome(activity) ? { activity: activity.value } : {}),
      ...(Option.isSome(replacedNotes) ? { replacedNotes: replacedNotes.value } : {}),
      ...(providers === undefined ? {} : { providers }),
    })
  })
}
