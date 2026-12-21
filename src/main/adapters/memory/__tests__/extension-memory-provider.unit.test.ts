import type { MemoryProviderDefinition } from '@openwaggle/extension-sdk'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import {
  adapter,
  API_KEY,
  KEY,
  memoryPins,
  readOnlyDefinition,
} from './extension-memory-provider.test-support'

describe('an extension Memory provider as the Host runs it (ADR 0097)', () => {
  it('qualifies, attributes, fills, caps, scrubs and marks read-only the notes it lists', async () => {
    const coordinated = adapter(
      readOnlyDefinition([
        { id: 'Travel.md', text: 'Travel\n  plans', details: `key ${API_KEY}` },
        { id: 'Long.md', text: 'x'.repeat(400), load: 'always', createdAt: 5 },
        { id: '', text: 'No ID' },
        { id: 'Blank.md', text: '   ' },
      ]),
    )

    const { notes } = await Effect.runPromise(coordinated.provider.list({ scope: PERSONAL_NOTES }))

    expect(notes).toEqual([
      {
        id: `${KEY}:Travel.md`,
        environmentId: KEY,
        text: 'Travel plans',
        details: 'key [REDACTED_API_KEY]',
        load: 'on-demand',
        generatedBy: 'user',
        providerKey: KEY,
        readOnly: true,
        createdAt: 0,
        updatedAt: 0,
      },
      expect.objectContaining({ id: `${KEY}:Long.md`, load: 'always', createdAt: 5, updatedAt: 5 }),
    ])
    expect(notes[1]?.text).toHaveLength(300)
    expect(notes[1]?.text.endsWith('…')).toBe(true)
    expect(coordinated).toMatchObject({ key: KEY, readOnly: true, extensionId: 'obsidian' })
  })

  it('gives up on a provider too slow to answer and aborts its call', async () => {
    let aborted = false
    const coordinated = adapter(
      readOnlyDefinition([], {
        list: (request) =>
          new Promise((resolve) => {
            request.signal?.addEventListener('abort', () => {
              aborted = true
              resolve({ notes: [] })
            })
          }),
      }),
    )

    const failure = await Effect.runPromise(
      Effect.flip(coordinated.provider.list({ scope: PERSONAL_NOTES })),
    )

    expect(failure).toMatchObject({ reason: 'unavailable' })
    expect(failure.message).toContain('Obsidian vault did not list its notes within')
    expect(aborted).toBe(true)
  })

  it('fails as unavailable when the provider throws, and refuses a write when read-only', async () => {
    const coordinated = adapter(
      readOnlyDefinition([], { search: () => Promise.reject(new Error('index broken')) }),
    )

    await expect(
      Effect.runPromise(coordinated.provider.search({ scope: PERSONAL_NOTES, query: 'x' })),
    ).rejects.toThrow('Obsidian vault could not search its notes.')
    await expect(
      Effect.runPromise(
        coordinated.provider.delete({ scope: PERSONAL_NOTES, ids: [NoteId(`${KEY}:a`)] }),
      ),
    ).rejects.toThrow(/read-only/u)
  })

  it('returns search passages, and keeps out notes for a set it does not keep', async () => {
    const coordinated = adapter(readOnlyDefinition([{ id: 'Travel.md', text: 'Travel' }]))

    const found = await Effect.runPromise(
      coordinated.provider.search({ scope: PERSONAL_NOTES, query: 'seat' }),
    )
    const project = await Effect.runPromise(
      coordinated.provider.list({ scope: { kind: 'project', projectPath: '/repo' } }),
    )

    expect(found.results).toEqual([
      expect.objectContaining({
        passage: 'Seats',
        note: expect.objectContaining({ text: 'Travel' }),
      }),
    ])
    expect(project.notes).toEqual([])
  })

  it('pins a read-only note host-side when the provider cannot, and lists it as always loaded', async () => {
    const coordinated = adapter(
      readOnlyDefinition([{ id: 'Travel.md', text: 'Travel' }]),
      memoryPins(),
    )

    await Effect.runPromise(
      coordinated.provider.setLoad?.({
        scope: PERSONAL_NOTES,
        id: NoteId(`${KEY}:Travel.md`),
        load: 'always',
      }) ?? Effect.void,
    )
    const always = await Effect.runPromise(
      coordinated.provider.list({ scope: PERSONAL_NOTES, load: 'always' }),
    )

    expect(always.notes.map((note) => note.id)).toEqual([`${KEY}:Travel.md`])
  })

  it('finds a Session’s notes by filtering list when the provider cannot, and is ready without a status', async () => {
    const coordinated = adapter(
      readOnlyDefinition([
        { id: 'a', text: 'From chat 1', sourceSessionId: 'chat-1' },
        { id: 'b', text: 'From chat 2', sourceSessionId: 'chat-2' },
      ]),
    )

    const { notes } = await Effect.runPromise(
      coordinated.provider.listBySourceSession({ sourceSessionId: 'chat-1' }),
    )

    expect(notes.map(({ note }) => note.text)).toEqual(['From chat 1'])
    await expect(Effect.runPromise(coordinated.status())).resolves.toEqual({ state: 'ready' })
  })

  it('saves with the provider’s own IDs and gives back qualified ones', async () => {
    const saves: unknown[] = []
    const definition: MemoryProviderDefinition = {
      id: 'notion',
      name: 'Notion',
      storageKind: 'cloud',
      scopes: ['personal'],
      list: () => Promise.resolve({ notes: [] }),
      search: () => Promise.resolve({ results: [] }),
      save: (request) => {
        saves.push({ id: request.note.id, replaces: request.replaces })
        return Promise.resolve({
          note: { id: 'page-9', text: request.note.text },
          replaced: ['old'],
        })
      },
      delete: (request) => Promise.resolve({ deleted: [...request.ids] }),
      getStatus: () => Promise.resolve({ state: 'needs-setup', message: 'Sign in to Notion.' }),
    }
    const coordinated = adapter(definition)

    const receipt = await Effect.runPromise(
      coordinated.provider.save({
        scope: PERSONAL_NOTES,
        note: {
          id: NoteId('n_01kcm3x5r0a1b2c3d4e5f6g7h8'),
          environmentId: 'env',
          text: 'Prefers tea.',
          load: 'always',
          createdAt: 1,
          updatedAt: 1,
          generatedBy: 'agent',
        },
        replaces: [NoteId(`${KEY}:old`)],
      }),
    )

    expect(saves).toEqual([{ id: 'n_01kcm3x5r0a1b2c3d4e5f6g7h8', replaces: ['old'] }])
    expect(receipt).toMatchObject({ note: { id: `${KEY}:page-9` }, replaced: [`${KEY}:old`] })
    await expect(Effect.runPromise(coordinated.status())).resolves.toEqual({
      state: 'needs-setup',
      message: 'Sign in to Notion.',
    })
  })
})
