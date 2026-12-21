import type {
  MemoryProviderReadNote,
  ReadWriteMemoryProviderDefinition,
} from '@openwaggle/extension-sdk'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import { fromPartial } from '@total-typescript/shoehorn'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { loadNoteToolProviders } from '../../../application/memory/note-tool-providers'
import { ExtensionMemoryProviderRegistry } from '../../../ports/extension-memory-provider-registry'
import { MemoryProvider, type MemoryProviderShape } from '../../../ports/memory-provider'
import { SettingsService } from '../../../services/settings-service'
import { memoryProvidersLayer } from '../../memory/memory-providers-live'
import { createHarness, memorySection } from './memory-extension.test-support'

const NOTEBOOK = 'ext:notebook/pages'

/** A read-write extension provider over an in-memory page list, as an extension registers it. */
function notebook(initial: readonly MemoryProviderReadNote[]) {
  const pages = new Map(initial.map((note) => [note.id, note]))
  const definition: ReadWriteMemoryProviderDefinition = {
    id: 'pages',
    name: 'Notebook',
    storageKind: 'local',
    scopes: ['personal'],
    list: (request) =>
      Promise.resolve({
        notes: [...pages.values()].filter(
          (note) => request.load === undefined || (note.load ?? 'on-demand') === request.load,
        ),
      }),
    search: (request) =>
      Promise.resolve({
        results: [...pages.values()]
          .filter((note) => note.text.toLowerCase().includes(request.query.toLowerCase()))
          .map((note) => ({ note, passage: 'Gate 12, seat 14C.' })),
      }),
    save: (request) => {
      pages.set(request.note.id, request.note)
      return Promise.resolve({ note: request.note, replaced: [] })
    },
    delete: (request) => Promise.resolve({ deleted: request.ids.filter((id) => pages.delete(id)) }),
  }
  return { definition, pages }
}

/** The Host's Memory: Comb and the notebook, turned on, through the live layer. */
function hostMemory(comb: MemoryProviderShape, definition: ReadWriteMemoryProviderDefinition) {
  const registered = {
    key: NOTEBOOK,
    extensionId: 'notebook',
    extensionName: 'Notebook',
    providerId: 'pages',
    packageScope: 'global',
    definition,
  } as const
  const settings = { ...DEFAULT_SETTINGS, memoryProvidersEnabled: { [NOTEBOOK]: true } }
  const dependencies = Layer.mergeAll(
    Layer.succeed(SettingsService, fromPartial({ get: () => Effect.succeed(settings) })),
    Layer.succeed(
      ExtensionMemoryProviderRegistry,
      fromPartial({ listRegistered: () => [registered], subscribe: () => () => undefined }),
    ),
  )
  const read = Effect.gen(function* () {
    const provider = yield* MemoryProvider
    const providers = yield* loadNoteToolProviders()
    return { provider, ...(providers === undefined ? {} : { providers }) }
  })
  return Effect.runPromise(
    read.pipe(
      Effect.provide(memoryProvidersLayer(Effect.succeed(comb))),
      Effect.provide(dependencies),
    ),
  )
}

describe('Memory with Comb and an extension provider in a Pi Chat Run (ADR 0097)', () => {
  it('saves where it is told, finds notes in both, and opens with the pinned notes of both', async () => {
    const pages = notebook([
      { id: 'Lisbon.md', text: 'Flight to Lisbon on Friday.' },
      { id: 'Seats.md', text: 'Prefers aisle seats.', load: 'always' },
    ])
    const harness = await createHarness({
      memory: (comb) => hostMemory(comb, pages.definition),
    })
    try {
      await harness.run('chat-a', 'Remember these, and find my flight.', [
        fauxAssistantMessage(fauxToolCall('save_note', { text: 'Answers in Spanish.' })),
        fauxAssistantMessage(
          fauxToolCall('save_note', {
            text: 'Trip budget is 900 euros.',
            load: 'on-demand',
            provider: NOTEBOOK,
          }),
        ),
        fauxAssistantMessage(fauxToolCall('search_notes', { query: 'lisbon' })),
        fauxAssistantMessage('Friday.'),
      ])
      await harness.run('chat-b', 'Hello', [fauxAssistantMessage('Hola.')])

      // Both tools name the providers, since two are on.
      expect(JSON.stringify(harness.requests[0])).toContain(`"enum":["comb","${NOTEBOOK}"]`)
      const { notes: combNotes } = await Effect.runPromise(
        harness.comb.list({ scope: { kind: 'personal' } }),
      )
      expect(combNotes.map((note) => note.text)).toEqual(['Answers in Spanish.'])
      expect([...pages.pages.values()].map((note) => note.text)).toContain(
        'Trip budget is 900 euros.',
      )
      const searched = JSON.stringify(harness.requests[3]?.messages.at(-1))
      expect(searched).toContain('Flight to Lisbon on Friday.')
      expect(searched).toContain('in Notebook')
      expect(searched).toContain('Gate 12, seat 14C.')
      const opening = memorySection(harness.requests[4])
      expect(opening).toContain('Answers in Spanish.')
      expect(opening).toContain(`[${NOTEBOOK}:Seats.md] Prefers aisle seats.`)
    } finally {
      await harness.dispose()
    }
  })

  it('keeps the note tools as they are with Comb alone', async () => {
    const harness = await createHarness()
    try {
      await harness.run('chat-a', 'Hello', [fauxAssistantMessage('Hi.')])

      expect(JSON.stringify(harness.requests[0])).not.toContain('"provider"')
    } finally {
      await harness.dispose()
    }
  })
})
