import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { MemoryActivityLog } from '../../../ports/memory-activity-log'
import {
  MemoryProvider,
  MemoryProviderError,
  MemoryProviderRefusal,
  type MemoryProviderShape,
} from '../../../ports/memory-provider'
import { SettingsService } from '../../../services/settings-service'
import { createMemoryProviderCoordinator } from '../memory-provider-coordinator'
import { revertNoteChange } from '../note-change-revert'
import { removeNotes } from '../note-corrections'
import { manageMemoryNotes } from '../notes-management'
import { inMemoryProvider, testNote } from './memory-providers.test-support'

const VAULT = 'ext:obsidian/vault'
const COMB_NOTE = testNote('n_01kcm3x5r0a1b2c3d4e5f6g7h8', 'Answers in Spanish.')
const VAULT_NOTE = testNote(`${VAULT}:n_1`, 'Likes tea.')
const REFUSED = new MemoryProviderRefusal('Vault refused: The note is locked.')

/** Comb and a vault each hold a note, and the vault answers every delete with `failure`. */
function harness(failure: MemoryProviderError) {
  const comb = inMemoryProvider({ key: 'comb', name: 'Comb', notes: [COMB_NOTE] })
  const vault = inMemoryProvider({ key: VAULT, name: 'Vault', notes: [VAULT_NOTE] })
  const { provider } = createMemoryProviderCoordinator({
    comb: comb.coordinated,
    extensions: () => [
      {
        ...vault.coordinated,
        scopes: ['personal', 'project'],
        provider: { ...vault.coordinated.provider, delete: () => Effect.fail(failure) },
      },
    ],
    choices: () =>
      Effect.succeed({ memoryProvidersEnabled: { [VAULT]: true }, memorySaveDestination: 'comb' }),
  })
  const recorded = vi.fn(() => Effect.void)
  const layer = Layer.mergeAll(
    Layer.succeed(MemoryProvider, provider),
    Layer.succeed(MemoryActivityLog, fromPartial({ record: recorded })),
    Layer.succeed(SettingsService, fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) })),
  )
  return { comb, vault, provider, layer, recorded }
}

describe('a delete of notes two providers hold, when one of them fails (ADR 0097)', () => {
  it('gives the Memory page the notes that went, for Undo, and why the other stayed', async () => {
    const { comb, vault, layer, recorded } = harness(REFUSED)

    const result = await Effect.runPromise(
      manageMemoryNotes({
        operation: 'delete',
        scope: { kind: 'personal' },
        noteIds: [VAULT_NOTE.id, COMB_NOTE.id],
      }).pipe(Effect.provide(layer)),
    )

    expect(result).toMatchObject({
      kind: 'deleted',
      notes: [{ id: COMB_NOTE.id }],
      message: 'Some notes stayed: Vault refused: The note is locked.',
    })
    expect([comb.held.size, vault.held.size]).toEqual([0, 1])
    expect(recorded).toHaveBeenCalledOnce()
  })

  it.each([
    ['a refusal, which is outside content', REFUSED, 'Vault refused: The note is locked.', 1],
    [
      'any other failure, in general words',
      new MemoryProviderError('unavailable', 'EACCES /Users/ada/vault'),
      'Memory is unavailable right now.',
      0,
    ],
  ])('tells the agent what stayed after %s', async (_name, failure, why, outsideReads) => {
    const { provider } = harness(failure)
    const onProviderNotesRead = vi.fn()
    const onWritten = vi.fn(() => Effect.void)

    const result = await Effect.runPromise(
      removeNotes({
        provider,
        scope: PERSONAL_NOTES,
        notes: [COMB_NOTE, VAULT_NOTE],
        confirmedByUser: false,
        onWritten,
        onProviderNotesRead,
      }),
    )

    expect(result.text).toBe(
      `Removed from Personal notes:\n- ${COMB_NOTE.id}: Answers in Spanish.\nNot removed, tell the user: ${VAULT_NOTE.id}. ${why}`,
    )
    expect(onWritten).toHaveBeenCalledWith({ removed: [COMB_NOTE.id] })
    expect(onProviderNotesRead).toHaveBeenCalledTimes(outsideReads)
  })

  it('fails when no note went', async () => {
    const { provider } = harness(REFUSED)

    const failure = await Effect.runPromise(
      Effect.flip(provider.delete({ scope: PERSONAL_NOTES, ids: [VAULT_NOTE.id] })),
    )

    expect(failure).toBe(REFUSED)
  })
})

describe('an Undo of a correction that moved a note to another provider (ADR 0097)', () => {
  it.each([
    ['why, when the provider refused', REFUSED, ' Vault refused: The note is locked.'],
    [
      'nothing internal otherwise',
      new MemoryProviderError('unavailable', 'EACCES /Users/ada/vault'),
      '',
    ],
  ])('says the corrected note is still there, and %s', async (_name, failure, why) => {
    const { comb, vault, provider, layer } = harness(failure)
    comb.held.clear()

    const reverted = await Effect.runPromise(
      revertNoteChange({
        provider,
        scope: PERSONAL_NOTES,
        change: {
          kind: 'saved',
          scope: 'personal',
          noteId: VAULT_NOTE.id,
          text: VAULT_NOTE.text,
          load: VAULT_NOTE.load,
          replaced: [COMB_NOTE],
          note: VAULT_NOTE,
        },
        sessionId: 'chat-1',
        toolCallId: 'call-1',
        action: 'undo',
        alwaysLoadedLimit: DEFAULT_SETTINGS.memoryAlwaysLoadedLimit,
      }).pipe(Effect.provide(layer)),
    )

    expect(reverted.state).not.toBe('undone')
    expect(reverted.message).toBe(
      `Undo stopped partway: “${COMB_NOTE.text}” came back, and a note it should have removed is still there.${why}`,
    )
    expect([comb.held.size, vault.held.size]).toEqual([1, 1])
  })
})

describe('an Undo that keeps a note, then cannot write another (ADR 0097)', () => {
  it('gives the reason of the write that stopped it', async () => {
    const { comb, provider, layer } = harness(REFUSED)
    comb.held.clear()
    const other = testNote('n_01kcm3x5r0a1b2c3d4e5f6g7h9', 'Works from home.')
    let saves = 0
    const stopping: MemoryProviderShape = {
      ...provider,
      save: (request) => {
        saves += 1
        return saves === 1
          ? provider.save(request)
          : Effect.fail(new MemoryProviderRefusal('Comb refused: The folder is full.'))
      },
    }

    const reverted = await Effect.runPromise(
      revertNoteChange({
        provider: stopping,
        scope: PERSONAL_NOTES,
        change: {
          kind: 'saved',
          scope: 'personal',
          noteId: VAULT_NOTE.id,
          text: VAULT_NOTE.text,
          load: VAULT_NOTE.load,
          replaced: [COMB_NOTE, other],
          note: VAULT_NOTE,
        },
        sessionId: 'chat-1',
        toolCallId: 'call-1',
        action: 'undo',
        alwaysLoadedLimit: DEFAULT_SETTINGS.memoryAlwaysLoadedLimit,
      }).pipe(Effect.provide(layer)),
    )

    expect(reverted.message).toBe(
      `Undo stopped partway: “${COMB_NOTE.text}” came back, and the other notes could not be written. Comb refused: The folder is full.`,
    )
  })
})

describe('a Project note moved to Personal notes that its provider will not remove', () => {
  it('says the note is in both places, not that nothing changed', async () => {
    const { layer, vault } = harness(REFUSED)

    const result = await Effect.runPromise(
      manageMemoryNotes({
        operation: 'move-to-personal',
        projectPath: '/code/app',
        noteId: VAULT_NOTE.id,
      }).pipe(Effect.provide(layer)),
    )

    expect(vault.held.size).toBe(1)
    expect(result).toEqual({
      kind: 'refused',
      message:
        'The note is in your Personal notes now, but it is still in the project: Vault refused: The note is locked.',
    })
  })
})

describe('a correction of notes two providers refuse to remove (ADR 0097)', () => {
  it('names the notes each reason is about', async () => {
    const [vault, wiki] = [VAULT, 'ext:wiki/pages'].map((key) =>
      inMemoryProvider({ key, notes: [testNote(`${key}:n_1`, 'Old.')] }),
    )
    if (vault === undefined || wiki === undefined) throw new Error('No providers')
    const failing = (held: typeof vault, failure: MemoryProviderError) => ({
      ...held.coordinated,
      provider: { ...held.coordinated.provider, delete: () => Effect.fail(failure) },
    })
    const { provider } = createMemoryProviderCoordinator({
      comb: inMemoryProvider({ key: 'comb' }).coordinated,
      extensions: () => [
        failing(vault, REFUSED),
        failing(wiki, new MemoryProviderError('unavailable', 'EACCES')),
      ],
      choices: () =>
        Effect.succeed({
          ...DEFAULT_SETTINGS,
          memoryProvidersEnabled: { [VAULT]: true, 'ext:wiki/pages': true },
          memorySaveDestination: 'comb',
        }),
    })

    const receipt = await Effect.runPromise(
      provider.save({
        scope: PERSONAL_NOTES,
        note: COMB_NOTE,
        newNote: true,
        replaces: [VAULT_NOTE.id, testNote('ext:wiki/pages:n_1', '').id],
      }),
    )

    expect(receipt.unremoved).toEqual([VAULT_NOTE.id, 'ext:wiki/pages:n_1'])
    expect(receipt.unremovedReasons).toEqual([`${VAULT_NOTE.id}: ${REFUSED.message}`])
  })
})
