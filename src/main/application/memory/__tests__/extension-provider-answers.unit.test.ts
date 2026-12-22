import path from 'node:path'
import type { MemoryProviderDefinition } from '@openwaggle/extension-sdk'
import { fromAny } from '@total-typescript/shoehorn'
import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { combCoordinatedProvider } from '../../../adapters/memory/memory-providers-live'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { createExtensionMemoryProvider } from '../../../adapters/memory/extension-memory-provider'
import { createFileMemoryActivityLog } from '../../../adapters/memory/file-memory-activity-log'
import { createFileSeenNotesStore } from '../../../adapters/memory/file-seen-notes-store'
import { NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createMemoryProviderCoordinator } from '../memory-provider-coordinator'
import { prepareRunMemory } from '../run-memory'
import { withSecretScrubbing } from '../secret-scrubbing-memory-provider'

const KEY = 'ext:vault/notes'
const COMB_NOTE = 'Answers in Spanish.'

/** What a careless extension resolves with where the contract asks for a result object. */
const GARBAGE: readonly [string, unknown][] = [
  ['undefined', undefined],
  ['null', null],
  ['a string', 'ok'],
  ['an empty object', {}],
  ['notes that are not an array', { notes: 'many', results: 'many', deleted: 1, replaced: 1 }],
  ['an array', []],
]

/** Every method resolves with `answer`, or `throws` for a synchronous throw. */
function brokenDefinition(answer: unknown, how: 'resolve' | 'throw' | 'reject') {
  const respond = () => {
    if (how === 'throw') throw new Error('index corrupt')
    return how === 'reject' ? Promise.reject(new Error('index corrupt')) : Promise.resolve(answer)
  }
  // The garbage is the point: these resolve with what the SDK's types forbid.
  const definition = fromAny<
    MemoryProviderDefinition,
    {
      readonly id: string
      readonly name: string
      readonly storageKind: 'local'
      readonly scopes: readonly ['personal']
      readonly list: () => unknown
      readonly search: () => unknown
      readonly save: () => unknown
      readonly delete: () => unknown
      readonly listBySourceSession: () => unknown
      readonly getStatus: () => unknown
    }
  >({
    id: 'notes',
    name: 'Vault',
    storageKind: 'local',
    scopes: ['personal'],
    list: respond,
    search: respond,
    save: respond,
    delete: respond,
    listBySourceSession: respond,
    getStatus: respond,
  })
  return definition
}

async function setup(definition: MemoryProviderDefinition) {
  const root = await temporaryTestDirectory('extension-answers-')
  const personalFolder = path.join(root, 'personal')
  const comb = createCombMemoryProvider({ personalFolder })
  await Effect.runPromise(
    comb.save({
      scope: PERSONAL_NOTES,
      note: {
        id: NoteId('n_01kcm3x5r0a1b2c3d4e5f6g7h8'),
        environmentId: 'env-home',
        text: COMB_NOTE,
        load: 'always',
        createdAt: 1,
        updatedAt: 1,
        generatedBy: 'agent',
      },
    }),
  )
  const extension = createExtensionMemoryProvider({
    registered: {
      key: KEY,
      extensionId: 'vault',
      extensionName: 'Vault',
      providerId: 'notes',
      packageScope: 'global',
      definition,
    },
    timeouts: { listMs: 200, searchMs: 200, writeMs: 200, statusMs: 200 },
  })
  const made = createMemoryProviderCoordinator({
    comb: combCoordinatedProvider(comb),
    extensions: () => [extension],
    choices: () =>
      Effect.succeed({ memoryProvidersEnabled: { [KEY]: true }, memorySaveDestination: 'comb' }),
  })
  const provider = withSecretScrubbing(made.provider)
  return { root, comb, extension, provider, directory: made.directory }
}

describe.each(GARBAGE)('a provider that resolves %s (ADR 0097)', (_name, answer) => {
  it('is left out of a list and a search with a diagnostic while Comb answers', async () => {
    const { provider } = await setup(brokenDefinition(answer, 'resolve'))

    const listed = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))
    const found = await Effect.runPromise(
      provider.search({ scope: PERSONAL_NOTES, query: 'Spanish' }),
    )

    expect(listed.notes.map((note) => note.text)).toEqual([COMB_NOTE])
    expect(listed.skipped).toEqual([
      { providerKey: KEY, name: 'Vault', reason: expect.stringContaining('cannot read') },
    ])
    expect(found.results.map((result) => result.note.text)).toEqual([COMB_NOTE])
    expect(found.skipped?.map((entry) => entry.providerKey)).toEqual([KEY])
  })

  it('fails every operation as unavailable, never as a defect', async () => {
    const { extension } = await setup(brokenDefinition(answer, 'resolve'))
    const { provider } = extension
    const note = {
      id: NoteId(`${KEY}:a`),
      environmentId: 'env',
      text: 'A note',
      load: 'on-demand' as const,
      createdAt: 1,
      updatedAt: 1,
      generatedBy: 'agent' as const,
    }

    const failures = await Effect.runPromise(
      Effect.all([
        Effect.flip(provider.list({ scope: PERSONAL_NOTES })),
        Effect.flip(provider.search({ scope: PERSONAL_NOTES, query: 'x' })),
        Effect.flip(provider.save({ scope: PERSONAL_NOTES, note })),
        Effect.flip(provider.delete({ scope: PERSONAL_NOTES, ids: [note.id] })),
        Effect.flip(provider.listBySourceSession({ sourceSessionId: 's1' })),
      ]),
    )

    expect(failures.map((failure) => failure.reason)).toEqual(Array(5).fill('unavailable'))
    await expect(Effect.runPromise(extension.status())).resolves.toMatchObject({
      state: 'unavailable',
    })
  })

  it('does not stop Run preparation: Comb’s notes still open the Run', async () => {
    const { root, provider } = await setup(brokenDefinition(answer, 'resolve'))

    const memory = await Effect.runPromise(
      prepareRunMemory({
        settings: { ...DEFAULT_SETTINGS, memoryInChats: true },
        session: {
          id: SessionId('chat-1'),
          projectPath: null,
          chatFolderPath: path.join(root, 'chat'),
        },
        worker: false,
        scheduledTask: false,
        provider,
        environment: { current: () => Effect.succeed('env-home') },
        seenNotes: createFileSeenNotesStore(path.join(root, 'seen-notes')),
        activity: createFileMemoryActivityLog(path.join(root, 'activity.json')),
        approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
      }),
    )

    expect(memory?.opening).toMatchObject({
      kind: 'loaded',
      text: expect.stringContaining(COMB_NOTE),
    })
  })
})

describe.each(['throw', 'reject'] as const)('a provider that fails by a %s', (how) => {
  it('is left out while Comb and Run preparation carry on', async () => {
    const { provider } = await setup(brokenDefinition(undefined, how))

    const listed = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))

    expect(listed.notes.map((note) => note.text)).toEqual([COMB_NOTE])
    expect(listed.skipped?.map((entry) => entry.providerKey)).toEqual([KEY])
  })
})

describe('a provider’s status', () => {
  it('is unavailable, with a reason, when it answers with something that is not a status', async () => {
    const { extension } = await setup(brokenDefinition({ state: 'sleeping' }, 'resolve'))

    await expect(Effect.runPromise(extension.status())).resolves.toEqual({
      state: 'unavailable',
      message: expect.stringContaining('cannot read'),
    })
  })
})
