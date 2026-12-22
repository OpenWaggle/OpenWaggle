import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import { fromPartial } from '@total-typescript/shoehorn'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadNoteToolProviders } from '../../../application/memory/note-tool-providers'
import {
  ExtensionMemoryProviderRegistry,
  type ExtensionMemoryProviderRegistryShape,
} from '../../../ports/extension-memory-provider-registry'
import { MemoryProvider, type MemoryProviderShape } from '../../../ports/memory-provider'
import { SettingsService } from '../../../services/settings-service'
import {
  fakeEmbeddings,
  HANDBOOK_KEY,
  installMemoryNotebookFixture,
  memoryNotebookHost,
  NOTEBOOK_KEY,
} from '../../extensions/__tests__/memory-notebook-fixture.test-support'
import { memoryProvidersLayer } from '../../memory/memory-providers-live'
import { createHarness } from './memory-extension.test-support'

const SIGNAL = new AbortController().signal

/**
 * The Memory Notebook fixture (`fixtures/extensions/openwaggle-memory-notebook`) in a Pi Chat Run:
 * activated through the trusted main activation service, its providers registered in the Host's
 * registry, turned on, and the notebook chosen as where saves go (ADR 0097). The note tools reach
 * it through OpenWaggle's coordinator, beside Comb.
 */
let globalRootPath = ''
let host: ReturnType<typeof memoryNotebookHost>

beforeAll(async () => {
  globalRootPath = await mkdtemp(path.join(os.tmpdir(), 'memory-notebook-run-'))
  host = memoryNotebookHost(await installMemoryNotebookFixture(globalRootPath), fakeEmbeddings())
})

afterAll(async () => {
  await host.dispose()
  await rm(globalRootPath, { recursive: true, force: true })
})

/** The Host's Memory with the fixture's providers on and the notebook as the save destination. */
function hostMemory(comb: MemoryProviderShape, registry: ExtensionMemoryProviderRegistryShape) {
  const settings = {
    ...DEFAULT_SETTINGS,
    memoryProvidersEnabled: { [NOTEBOOK_KEY]: true, [HANDBOOK_KEY]: true },
    memorySaveDestination: NOTEBOOK_KEY,
  }
  const dependencies = Layer.mergeAll(
    Layer.succeed(SettingsService, fromPartial({ get: () => Effect.succeed(settings) })),
    Layer.succeed(ExtensionMemoryProviderRegistry, registry),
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

describe('the Memory Notebook fixture in a Pi Chat Run', () => {
  it('saves to the notebook and finds notes in the notebook and the handbook', async () => {
    const registry = await host.activate()
    try {
      const harness = await createHarness({ memory: (comb) => hostMemory(comb, registry) })
      try {
        await harness.run('chat-a', 'Remember my seat, then find the Friday notes.', [
          fauxAssistantMessage(
            fauxToolCall('save_note', { text: 'Prefers aisle seats on the Friday flight.' }),
          ),
          fauxAssistantMessage(fauxToolCall('search_notes', { query: 'Friday' })),
          fauxAssistantMessage('Found them.'),
        ])

        // The save went to the notebook, the destination, and not to Comb.
        const { notes: combNotes } = await Effect.runPromise(
          harness.comb.list({ scope: { kind: 'personal' } }),
        )
        expect(combNotes).toEqual([])
        const notebook = await host.provider(NOTEBOOK_KEY)
        const { notes } = await notebook.list({ signal: SIGNAL, scope: { kind: 'personal' } })
        expect(notes).toMatchObject([
          { text: 'Prefers aisle seats on the Friday flight.', sourceSessionId: 'chat-a' },
        ])

        // save_note names only the writable providers; search_notes names all three.
        const tools = JSON.stringify(harness.requests[0])
        expect(tools).toContain(`"enum":["comb","${NOTEBOOK_KEY}"]`)
        expect(tools).toContain(`"enum":["comb","${HANDBOOK_KEY}","${NOTEBOOK_KEY}"]`)

        const searched = JSON.stringify(harness.requests[2]?.messages.at(-1))
        expect(searched).toContain('Prefers aisle seats on the Friday flight.')
        expect(searched).toContain('in Notebook')
        expect(searched).toContain('The Friday café demo shows what the handbook team shipped')
        expect(searched).toContain('in Handbook')
      } finally {
        await harness.dispose()
      }
    } finally {
      await host.deactivate()
    }
  })
})
