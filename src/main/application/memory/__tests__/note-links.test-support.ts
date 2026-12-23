import { fromPartial } from '@total-typescript/shoehorn'
import type { MemoryNoteLinkRequest } from '@shared/types/memory-notes-page'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { testNote } from '../../../adapters/memory/__tests__/comb-test-support'
import type { Note } from '../../../domain/memory/note'
import { NoteId } from '../../../domain/memory/note'
import { MemoryProvider, type ListNotesRequest } from '../../../ports/memory-provider'
import {
  type CoordinatedMemoryProvider,
  MemoryProviderDirectory,
} from '../../../ports/memory-providers'
import { SettingsService } from '../../../services/settings-service'
import { createNoteLinkApprovals } from '../note-link-approvals'
import { resolveMemoryNoteLink } from '../note-links'

export const PROVIDER_KEY = 'ext:memory-notebook/handbook'
export const EXTENSION_ID = 'memory-notebook'
export const OBSIDIAN_URL = 'obsidian://open?vault=Handbook&file=Team'
/** Where a global package's Allows are kept (`noteLinkAllowKey`). */
export const GLOBAL_KEY = `global:${EXTENSION_ID}`

export function extensionNote(rawId: string, openUrl?: string) {
  return testNote({
    id: NoteId(`${PROVIDER_KEY}:${rawId}`),
    providerKey: PROVIDER_KEY,
    ...(openUrl === undefined ? {} : { openUrl }),
  })
}

/**
 * The Host's Memory with one extension provider holding `notes`, whose manifest declares
 * `schemes`, and Settings kept in memory so a saved Allow is read back.
 */
export function harness(options: {
  notes: readonly Note[]
  readonly schemes?: readonly string[]
  readonly allowed?: Settings['extensionOpenUrlSchemesAllowed']
  readonly failSave?: true
  /** The provider's package is in this project. */
  readonly projectPath?: string
  /** Settings reads and writes give way to other fibers, so racing writers interleave. */
  readonly interleave?: true
}) {
  let settings: Settings = {
    ...DEFAULT_SETTINGS,
    extensionOpenUrlSchemesAllowed: options.allowed ?? {},
  }
  const listed: ListNotesRequest[] = []
  const provider: CoordinatedMemoryProvider = fromPartial({
    key: PROVIDER_KEY,
    name: 'Handbook',
    extensionId: EXTENSION_ID,
    extensionName: 'Memory Notebook',
    ...(options.schemes === undefined ? {} : { openUrlSchemes: options.schemes }),
    ...(options.projectPath === undefined ? {} : { projectPath: options.projectPath }),
  })
  const giveWay = options.interleave ? Effect.yieldNow : Effect.void
  const layer = Layer.mergeAll(
    Layer.succeed(
      MemoryProvider,
      fromPartial({
        list: (request: ListNotesRequest) => {
          listed.push(request)
          return Effect.succeed({ notes: options.notes })
        },
      }),
    ),
    Layer.succeed(
      MemoryProviderDirectory,
      fromPartial({ registered: () => Effect.succeed([provider]) }),
    ),
    Layer.succeed(
      SettingsService,
      fromPartial({
        get: () => Effect.sync(() => settings).pipe(Effect.tap(() => giveWay)),
        update: (partial: Partial<Settings>) =>
          options.failSave
            ? Effect.fail(new Error('disk full'))
            : giveWay.pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    settings = { ...settings, ...partial }
                  }),
                ),
              ),
      }),
    ),
  )
  const approvals = createNoteLinkApprovals()
  return {
    listed,
    allowed: () => settings.extensionOpenUrlSchemesAllowed,
    /** The provider gives the note another link from now on. */
    relink: (notes: readonly Note[]) => {
      options.notes = notes
    },
    /** The decision as an Effect, to race it against other writers. */
    resolveEffect: (request: Omit<MemoryNoteLinkRequest, 'scope'>) =>
      resolveMemoryNoteLink({ scope: { kind: 'personal' }, ...request }, approvals),
    resolve: (request: Omit<MemoryNoteLinkRequest, 'scope'>) =>
      Effect.runPromise(
        Effect.provide(
          resolveMemoryNoteLink({ scope: { kind: 'personal' }, ...request }, approvals),
          layer,
        ),
      ),
    /** Asks, then answers Allow with the question's token. */
    allow: async (noteId: string) => {
      const asked = await Effect.runPromise(
        Effect.provide(
          resolveMemoryNoteLink({ scope: { kind: 'personal' }, noteId }, approvals),
          layer,
        ),
      )
      if (asked.kind !== 'needs-approval') throw new Error(`expected a question, got ${asked.kind}`)
      return asked.approvalToken
    },
    run: <A, E>(
      effect: Effect.Effect<A, E, SettingsService | MemoryProvider | MemoryProviderDirectory>,
    ) => Effect.runPromise(Effect.provide(effect, layer)),
  }
}
