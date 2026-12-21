import type { MemoryProviderDefinition } from '@openwaggle/extension-sdk'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import { createExtensionMemoryProvider } from '../extension-memory-provider'
import {
  adapter,
  KEY,
  memoryPins,
  readOnlyDefinition,
} from './extension-memory-provider.test-support'

describe('an extension Memory provider’s notes, links and requests (ADR 0097)', () => {
  it('pins a read-write provider’s long, multi-line note host-side and never saves it back', async () => {
    const longText = `${'Line one of a long note. '.repeat(20)}\nLine two.\n  Line three.`
    const longDetails = `Details\n${'more '.repeat(900)}`
    const saves: unknown[] = []
    const definition: MemoryProviderDefinition = {
      id: 'notion',
      name: 'Notion',
      storageKind: 'local',
      scopes: ['personal'],
      list: () =>
        Promise.resolve({ notes: [{ id: 'Long', text: longText, details: longDetails }] }),
      search: () => Promise.resolve({ results: [] }),
      save: (request) => {
        saves.push(request)
        return Promise.resolve({ note: request.note, replaced: [] })
      },
      delete: () => Promise.resolve({ deleted: [] }),
    }
    const coordinated = adapter(definition, memoryPins())

    await Effect.runPromise(
      coordinated.provider.setLoad?.({
        scope: PERSONAL_NOTES,
        id: NoteId(`${KEY}:Long`),
        load: 'always',
      }) ?? Effect.void,
    )
    const always = await Effect.runPromise(
      coordinated.provider.list({ scope: PERSONAL_NOTES, load: 'always' }),
    )

    expect(saves).toEqual([])
    expect(always.notes.map((note) => note.id)).toEqual([`${KEY}:Long`])
    expect(always.notes[0]).toMatchObject({ shortened: true, load: 'always' })
  })

  it('prunes the pins of notes a full listing no longer shows, and not on a partial one', async () => {
    let held = [
      { id: 'a', text: 'A' },
      { id: 'b', text: 'B' },
    ]
    const definition: MemoryProviderDefinition = {
      id: 'notion',
      name: 'Notion',
      storageKind: 'local',
      scopes: ['personal'],
      list: () => Promise.resolve({ notes: held }),
      search: () => Promise.resolve({ results: [] }),
      save: (request) => Promise.resolve({ note: request.note, replaced: [] }),
      delete: () => Promise.resolve({ deleted: [] }),
    }
    const pins = memoryPins()
    const { provider } = adapter(definition, pins)
    for (const id of ['a', 'b']) {
      await Effect.runPromise(
        provider.setLoad?.({ scope: PERSONAL_NOTES, id: NoteId(`${KEY}:${id}`), load: 'always' }) ??
          Effect.void,
      )
    }
    held = [{ id: 'a', text: 'A' }]

    await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'current' }))
    expect([...((await Effect.runPromise(pins.read(KEY))).get('personal')?.keys() ?? [])]).toEqual([
      'a',
      'b',
    ])

    await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))
    expect([...((await Effect.runPromise(pins.read(KEY))).get('personal')?.keys() ?? [])]).toEqual([
      'a',
    ])
  })

  it('keeps an https link to the note and drops every other kind of link, naming only the provider', async () => {
    const coordinated = adapter(
      readOnlyDefinition([
        { id: 'a', text: 'Web', openUrl: 'https://vault.example/a' },
        { id: 'b', text: 'Obsidian', openUrl: 'obsidian://open?vault=Work&file=b.md' },
        { id: 'c', text: 'Script', openUrl: 'javascript:alert(1)' },
        { id: 'd', text: 'File', openUrl: 'file:///etc/passwd' },
        { id: 'e', text: 'Plain http', openUrl: 'http://vault.example/e' },
        { id: 'f', text: 'Relative', openUrl: '/notes/f' },
        { id: 'g', text: 'Long', openUrl: `https://vault.example/${'x'.repeat(5000)}` },
      ]),
    )

    const { notes } = await Effect.runPromise(coordinated.provider.list({ scope: PERSONAL_NOTES }))

    expect(notes.map((note) => [note.text, note.openUrl])).toEqual([
      ['Web', 'https://vault.example/a'],
      ['Obsidian', undefined],
      ['Script', undefined],
      ['File', undefined],
      ['Plain http', undefined],
      ['Relative', undefined],
      ['Long', undefined],
    ])
  })

  it('names the project of a provider a project’s extension registered', () => {
    const definition = readOnlyDefinition([])
    const projectScoped = createExtensionMemoryProvider({
      registered: {
        key: KEY,
        extensionId: 'obsidian',
        extensionName: 'Obsidian',
        providerId: 'vault',
        packageScope: 'project',
        projectPath: '/repo',
        definition,
      },
    })

    expect(projectScoped.projectPath).toBe('/repo')
    expect(adapter(definition)).not.toHaveProperty('projectPath')
  })

  it('gives every request an AbortSignal, as the SDK types promise', async () => {
    const signals: unknown[] = []
    const note = { id: 'a', text: 'A note' }
    const definition: MemoryProviderDefinition = {
      id: 'notion',
      name: 'Notion',
      storageKind: 'local',
      scopes: ['personal'],
      list: (request) => {
        signals.push(request.signal)
        return Promise.resolve({ notes: [note] })
      },
      search: (request) => {
        signals.push(request.signal)
        return Promise.resolve({ results: [] })
      },
      save: (request) => {
        signals.push(request.signal)
        return Promise.resolve({ note: request.note, replaced: [] })
      },
      delete: (request) => {
        signals.push(request.signal)
        return Promise.resolve({ deleted: [] })
      },
      listBySourceSession: (request) => {
        signals.push(request.signal)
        return Promise.resolve({ notes: [] })
      },
      setLoad: (request) => {
        signals.push(request.signal)
        return Promise.resolve()
      },
    }
    const { provider } = adapter(definition)
    const id = NoteId(`${KEY}:a`)
    const saved = {
      id,
      environmentId: 'env',
      text: 'A note',
      load: 'on-demand' as const,
      createdAt: 1,
      updatedAt: 1,
      generatedBy: 'agent' as const,
    }

    await Effect.runPromise(
      Effect.all([
        provider.list({ scope: PERSONAL_NOTES }),
        provider.search({ scope: PERSONAL_NOTES, query: 'a' }),
        provider.save({ scope: PERSONAL_NOTES, note: saved }),
        provider.delete({ scope: PERSONAL_NOTES, ids: [id] }),
        provider.listBySourceSession({ sourceSessionId: 's' }),
        provider.setLoad?.({ scope: PERSONAL_NOTES, id, load: 'always' }) ?? Effect.void,
      ]),
    )

    expect(signals.length).toBeGreaterThanOrEqual(6)
    expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true)
  })

  it('does not mark a note shortened when nothing was cut', async () => {
    const coordinated = adapter(
      readOnlyDefinition([{ id: 'Short', text: 'Travel\nplans', details: 'Fits.' }]),
    )

    const { notes } = await Effect.runPromise(coordinated.provider.list({ scope: PERSONAL_NOTES }))

    expect(notes[0]).not.toHaveProperty('shortened')
  })
})
