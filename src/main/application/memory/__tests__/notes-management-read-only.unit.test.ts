import { fromPartial } from '@total-typescript/shoehorn'
import { safeDecodeUnknown } from '@shared/schema'
import { noteRecordSchema } from '@shared/schemas/memory'
import { memoryNotesCommandSchema } from '@shared/schemas/memory-notes-page'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { MemoryActivityLog } from '../../../ports/memory-activity-log'
import { MemoryProvider } from '../../../ports/memory-provider'
import { MemoryProviderDirectory } from '../../../ports/memory-providers'
import { SettingsService } from '../../../services/settings-service'
import { restoredNote } from '../../../domain/memory/note-arguments'
import { createMemoryProviderCoordinator } from '../memory-provider-coordinator'
import { manageMemoryNotes } from '../notes-management'
import { inMemoryProvider, testNote } from './memory-providers.test-support'

const VAULT = 'ext:obsidian/vault'
const PAGE = `${VAULT}:Travel.md`
const NOTION = 'ext:notion/pages'
const LONG_NOTE = `${NOTION}:Long`
const PROJECT_PATH = '/work/app'

function harness(pageText?: string) {
  const vault = inMemoryProvider({
    key: VAULT,
    name: 'Vault',
    readOnly: true,
    notes: [
      testNote(PAGE, 'Travel', {
        readOnly: true,
        load: 'on-demand',
        providerKey: VAULT,
        ...(pageText === undefined ? {} : { details: pageText }),
      }),
    ],
  })
  const notion = inMemoryProvider({
    key: NOTION,
    name: 'Notion',
    notes: [
      testNote(LONG_NOTE, `${'x'.repeat(299)}…`, {
        providerKey: NOTION,
        shortened: true,
        load: 'on-demand',
      }),
    ],
  })
  const notionWithProject = {
    ...notion.coordinated,
    scopes: ['personal', 'project'] as const,
  }
  const loads: string[] = []
  const coordinated = {
    ...vault.coordinated,
    provider: {
      ...vault.coordinated.provider,
      setLoad: (request: { readonly load: string }) =>
        Effect.sync(() => {
          loads.push(request.load)
        }),
    },
  }
  const { provider, directory } = createMemoryProviderCoordinator({
    comb: inMemoryProvider({ key: 'comb' }).coordinated,
    extensions: () => [coordinated, notionWithProject],
    choices: () =>
      Effect.succeed({
        memoryProvidersEnabled: { [VAULT]: true, [NOTION]: true },
        memorySaveDestination: 'comb',
      }),
  })
  const layer = Layer.mergeAll(
    Layer.succeed(MemoryProvider, provider),
    Layer.succeed(MemoryProviderDirectory, directory),
    Layer.succeed(
      MemoryActivityLog,
      fromPartial({ record: () => Effect.void, forget: () => Effect.void }),
    ),
    Layer.succeed(SettingsService, fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) })),
  )
  const manage = (command: Parameters<typeof manageMemoryNotes>[0]) =>
    Effect.runPromise(manageMemoryNotes(command).pipe(Effect.provide(layer)))
  return { manage, loads, vault, notion }
}

describe('the notes page and read-only notes (ADR 0097)', () => {
  it('refuses to edit or delete a read-only note, and changes nothing', async () => {
    const { manage, vault } = harness()
    const scope = { kind: 'personal' } as const

    const edited = await manage({
      operation: 'edit',
      scope,
      noteId: PAGE,
      text: 'Changed',
      details: '',
      until: { kind: 'keep' },
    })
    const deleted = await manage({ operation: 'delete', scope, noteIds: [PAGE] })

    expect(edited).toMatchObject({ kind: 'refused', message: expect.stringMatching(/read-only/u) })
    expect(deleted).toMatchObject({ kind: 'refused', message: expect.stringMatching(/read-only/u) })
    expect(vault.held.get(PAGE)?.text).toBe('Travel')
  })

  it('pins a read-only note through the provider’s pin, not a save', async () => {
    const { manage, loads } = harness()

    const result = await manage({
      operation: 'set-load',
      scope: { kind: 'personal' },
      noteId: PAGE,
      load: 'always',
    })

    expect(result).toEqual({ kind: 'done' })
    expect(loads).toEqual(['always'])
  })

  it('refuses to pin a page whose text would pass the limit', async () => {
    const { manage, loads } = harness('x'.repeat(3 * DEFAULT_SETTINGS.memoryAlwaysLoadedLimit))

    const result = await manage({
      operation: 'set-load',
      scope: { kind: 'personal' },
      noteId: PAGE,
      load: 'always',
    })

    expect(result).toMatchObject({
      kind: 'refused',
      message: expect.stringContaining('over the limit'),
    })
    expect(loads).toEqual([])
  })

  // Round-2 review P2: shortened notes are capped copies and must never be written back.
  it('refuses to edit, move or restore a shortened note, naming its provider', async () => {
    const { manage, notion } = harness()
    const scope = { kind: 'personal' } as const
    const original = notion.held.get(LONG_NOTE)
    if (original === undefined) throw new Error('Expected shortened note')

    const edited = await manage({
      operation: 'edit',
      scope,
      noteId: LONG_NOTE,
      text: 'Capped replacement',
      details: '',
      until: { kind: 'keep' },
    })
    const moved = await manage({
      operation: 'move-to-personal',
      projectPath: PROJECT_PATH,
      noteId: LONG_NOTE,
    })
    const restored = await manage({
      operation: 'restore',
      scope,
      notes: [original],
    })
    const decodedRecord = safeDecodeUnknown(noteRecordSchema, original)
    const decodedRestore = safeDecodeUnknown(memoryNotesCommandSchema, {
      operation: 'restore',
      scope,
      notes: [original],
    })

    expect(decodedRecord.success && decodedRecord.data.shortened).toBe(true)
    expect(
      decodedRestore.success &&
        decodedRestore.data.operation === 'restore' &&
        decodedRestore.data.notes[0]?.shortened,
    ).toBe(true)

    expect(edited).toEqual({
      kind: 'refused',
      message: 'This note is longer than Memory shows. Edit it where it is kept, in Notion.',
    })
    expect(moved).toEqual({
      kind: 'refused',
      message: 'This note is longer than Memory shows. Edit it where it is kept, in Notion.',
    })
    expect(restored).toEqual({
      kind: 'refused',
      message:
        'This note is longer than Memory shows, so it cannot be restored without losing the rest. Restore it where it is kept, in Notion.',
    })
    expect(restoredNote(original)).toBeNull()
    expect(notion.held.get(LONG_NOTE)?.text).toBe(original.text)

    // Mixed restore: restores non-shortened notes while still refusing the shortened one.
    const normalNote = testNote('n_01kcm3x5r0a1b2c3d4e5f6g7h9', 'Regular note', {
      load: 'on-demand',
    })
    const mixed = await manage({
      operation: 'restore',
      scope,
      notes: [normalNote, original],
    })
    expect(mixed).toEqual({
      kind: 'refused',
      message:
        'This note is longer than Memory shows, so it cannot be restored without losing the rest. Restore it where it is kept, in Notion.',
    })
    const afterMixed = await manage({
      operation: 'delete',
      scope,
      noteIds: [normalNote.id],
    })
    expect(afterMixed).toMatchObject({
      kind: 'deleted',
      notes: [expect.objectContaining({ id: normalNote.id })],
    })
  })
})
