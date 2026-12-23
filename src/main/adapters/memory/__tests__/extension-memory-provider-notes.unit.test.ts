import type { MemoryProviderDefinition } from '@openwaggle/extension-sdk'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import { createExtensionMemoryProvider } from '../extension-memory-provider'
import {
  adapter,
  API_KEY,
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

  // Round-2 review P2: a single bad/empty/missing listing must never wipe user pins.
  it('prunes pins only after two consecutive clean, non-empty full listings miss them', async () => {
    let held: { readonly id: string; readonly text: string }[] = [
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
    const pinKeys = async () => [
      ...((await Effect.runPromise(pins.read(KEY))).get('personal')?.keys() ?? []),
    ]

    // Empty full listings never prune, even repeatedly.
    held = []
    await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))
    await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))
    expect(await pinKeys()).toEqual(['a', 'b'])

    // A listing with a dropped (unreadable) note never prunes.
    held = [
      { id: 'a', text: 'A' },
      { id: '', text: 'Unreadable' },
    ]
    await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))
    await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))
    expect(await pinKeys()).toEqual(['a', 'b'])

    // Partial (expiry: current) listing never prunes.
    held = [{ id: 'a', text: 'A' }]
    await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'current' }))
    expect(await pinKeys()).toEqual(['a', 'b'])

    // First clean missing full listing keeps the pin.
    await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))
    expect(await pinKeys()).toEqual(['a', 'b'])

    // Reappearing resets the miss counter, so the next single miss still keeps it.
    held = [
      { id: 'a', text: 'A' },
      { id: 'b', text: 'B' },
    ]
    await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))
    held = [{ id: 'a', text: 'A' }]
    await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))
    expect(await pinKeys()).toEqual(['a', 'b'])

    // Second consecutive clean missing full listing prunes the missing pin.
    await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))
    expect(await pinKeys()).toEqual(['a'])
  })

  // Round-2 review P3: scrub uncapped text, details and passages before capping so straddling secrets cannot leak.
  it('scrubs secrets that straddle the text, details or passage cap before cutting', async () => {
    const straddlingText = `${'a'.repeat(285)} ${API_KEY}`
    const straddlingDetails = `${'b'.repeat(3985)} ${API_KEY}`
    const straddlingPassage = `${'c'.repeat(3985)} ${API_KEY}`
    const coordinated = adapter(
      readOnlyDefinition([{ id: 'Leak.md', text: straddlingText, details: straddlingDetails }], {
        search: () =>
          Promise.resolve({
            results: [
              {
                note: { id: 'Leak.md', text: straddlingText },
                passage: straddlingPassage,
              },
            ],
          }),
      }),
    )

    const { notes } = await Effect.runPromise(coordinated.provider.list({ scope: PERSONAL_NOTES }))
    const { results } = await Effect.runPromise(
      coordinated.provider.search({ scope: PERSONAL_NOTES, query: 'leak' }),
    )

    expect(notes[0]?.text).not.toContain(API_KEY.slice(0, 12))
    expect(notes[0]?.text).toContain('[REDACTED')
    expect(notes[0]?.details).not.toContain(API_KEY.slice(0, 12))
    expect(notes[0]?.details).toContain('[REDACTED')
    expect(results[0]?.passage).not.toContain(API_KEY.slice(0, 12))
    expect(results[0]?.passage).toContain('[REDACTED')

    // A note that exceeded the cap before scrubbing stays marked shortened even if redaction shrinks it.
    const shrunkByRedaction = `${'d'.repeat(275)} ${API_KEY}`
    expect(shrunkByRedaction.length).toBeGreaterThan(300)
    const shrunk = adapter(readOnlyDefinition([{ id: 'Shrunk.md', text: shrunkByRedaction }]))
    const listedShrunk = await Effect.runPromise(shrunk.provider.list({ scope: PERSONAL_NOTES }))
    expect(listedShrunk.notes[0]?.text.length).toBeLessThanOrEqual(300)
    expect(listedShrunk.notes[0]?.shortened).toBe(true)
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

  it('keeps a link whose scheme the manifest declares, and still drops a refused one (Q53)', async () => {
    const definition = readOnlyDefinition([
      { id: 'b', text: 'Obsidian', openUrl: 'obsidian://open?vault=Work&file=b.md' },
      { id: 'c', text: 'Script', openUrl: 'javascript:alert(1)' },
      { id: 'h', text: 'Zotero', openUrl: 'zotero://select/items/1' },
    ])
    const coordinated = createExtensionMemoryProvider({
      registered: {
        key: KEY,
        extensionId: 'obsidian',
        extensionName: 'Obsidian',
        providerId: definition.id,
        packageScope: 'global',
        definition,
        // A manifest never gets `javascript` past validation; the Host refuses it anyway.
        openUrlSchemes: ['obsidian', 'javascript'],
      },
    })

    const { notes } = await Effect.runPromise(coordinated.provider.list({ scope: PERSONAL_NOTES }))

    expect(coordinated.openUrlSchemes).toEqual(['obsidian', 'javascript'])
    expect(notes.map((note) => [note.text, note.openUrl])).toEqual([
      ['Obsidian', 'obsidian://open?vault=Work&file=b.md'],
      ['Script', undefined],
      ['Zotero', undefined],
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
