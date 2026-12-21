import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { runMemoryProviderContractTests } from '@openwaggle/extension-sdk/testing'
import { validateExtensionManifest } from '@openwaggle/extension-sdk/validation'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { DiscoveredExtensionPackage } from '../../../extensions/types'
import {
  fakeEmbeddings,
  HANDBOOK_KEY,
  installMemoryNotebookFixture,
  memoryNotebookHost,
  NOTEBOOK_KEY,
} from './memory-notebook-fixture.test-support'

/**
 * The Memory Notebook fixture (`fixtures/extensions/openwaggle-memory-notebook`) against the public
 * Memory provider contract, activated as the app activates it: the built package discovered from a
 * global extension folder, its bundled `trusted.main` module imported by the trusted main loader,
 * and its `sdk.sqlite` calls going through the capability broker to the Host's better-sqlite3
 * databases (ADR 0097). Only the embedding model is faked.
 */
let globalRootPath = ''
let extensionPackage: DiscoveredExtensionPackage
let host: ReturnType<typeof memoryNotebookHost>
const embeddings = fakeEmbeddings()

beforeAll(async () => {
  globalRootPath = await mkdtemp(path.join(os.tmpdir(), 'memory-notebook-global-'))
  extensionPackage = await installMemoryNotebookFixture(globalRootPath)
  host = memoryNotebookHost(extensionPackage, embeddings)
})

afterAll(async () => {
  await host.dispose()
  await rm(globalRootPath, { recursive: true, force: true })
})

function contractProvider(key: string, embeddingsReady: boolean) {
  return async () => {
    embeddings.state.available = embeddingsReady
    await host.activate()
    return { provider: await host.provider(key), cleanup: () => host.deactivate() }
  }
}

describe('Memory Notebook fixture package', () => {
  it('is a valid package whose built modules import nothing', async () => {
    const manifest: unknown = JSON.parse(
      await readFile(path.join(extensionPackage.packagePath, 'openwaggle.extension.json'), 'utf8'),
    )
    expect(validateExtensionManifest(manifest).success).toBe(true)
    expect(extensionPackage.diagnostics).toEqual([])
    for (const built of ['dist/main.mjs', 'dist/settings.js']) {
      const code = await readFile(path.join(extensionPackage.packagePath, built), 'utf8')
      expect(code).not.toMatch(/^\s*import\b/mu)
    }
  })

  it('registers both providers with what the manifest declares, and removes them when it stops', async () => {
    const registry = await host.activate()
    try {
      const declared = extensionPackage.manifest?.contributions?.memoryProviders ?? []
      const registered = registry.listRegistered()
      expect(registered.map((entry) => entry.key).sort()).toEqual([HANDBOOK_KEY, NOTEBOOK_KEY])
      for (const entry of registered) {
        const manifestEntry = declared.find((item) => item.id === entry.providerId)
        expect(entry.definition).toMatchObject({
          name: manifestEntry?.name,
          storageKind: manifestEntry?.storageKind,
          scopes: manifestEntry?.scopes,
        })
        expect(entry.definition.readOnly === true).toBe(manifestEntry?.readOnly === true)
        expect(entry.definition.settingsSectionId).toBe(manifestEntry?.settingsSectionId)
      }
      const handbook = await host.provider(HANDBOOK_KEY)
      expect(handbook.setLoad).toBeUndefined()
      const { notes } = await handbook.list({ scope: { kind: 'personal' } })
      expect(notes.every((note) => note.folder !== undefined && note.openUrl !== undefined)).toBe(
        true,
      )
    } finally {
      await host.deactivate()
    }
    expect(registry.listRegistered()).toEqual([])
  })

  it('re-ranks with the embedding model when it is ready, and searches lexically when not', async () => {
    embeddings.state.available = true
    await host.activate()
    try {
      const notebook = await host.provider(NOTEBOOK_KEY)
      if (notebook.readOnly === true) throw new Error('The notebook must be read-write.')
      const scope = { kind: 'personal' } as const
      const base = { load: 'on-demand', createdAt: 1, updatedAt: 1, generatedBy: 'agent' } as const
      await notebook.save({ scope, note: { ...base, id: 'a', text: 'Lisbon flight on Friday' } })
      await notebook.save({
        scope,
        note: { ...base, id: 'b', text: 'Lisbon hotel near the river' },
      })

      const ranked = await notebook.search({ scope, query: 'Lisbon flight' })
      expect(ranked.results.map((result) => result.note.id).sort()).toEqual(['a', 'b'])
      expect(embeddings.state.embedCalls).toBeGreaterThan(0)

      embeddings.state.available = false
      const calls = embeddings.state.embedCalls
      const lexical = await notebook.search({ scope, query: 'river' })
      expect(lexical.results.map((result) => result.note.id)).toEqual(['b'])
      expect(embeddings.state.embedCalls).toBe(calls)
    } finally {
      await host.deactivate()
    }
  })

  it('tells OpenWaggle when the settings section resets the notebook', async () => {
    await host.activate()
    try {
      const notebook = await host.provider(NOTEBOOK_KEY)
      if (notebook.readOnly === true) throw new Error('The notebook must be read-write.')
      const scope = { kind: 'personal' } as const
      await notebook.save({
        scope,
        note: {
          id: 'a',
          text: 'A note the reset removes',
          load: 'on-demand',
          createdAt: 1,
          updatedAt: 1,
          generatedBy: 'agent',
        },
      })
      host.events.length = 0
      // What Reset notebook does in the settings section's frame, on the same database.
      const db = await host.settingsSectionSqlite().open('notes')
      await db.transaction([
        { sql: 'DELETE FROM notes' },
        { sql: "UPDATE meta SET value = value + 1 WHERE key = 'generation'" },
      ])

      await vi.waitFor(
        () => {
          expect(host.events).toContainEqual(
            expect.objectContaining({ kind: 'notes-changed', key: NOTEBOOK_KEY }),
          )
        },
        { timeout: 5000 },
      )
      expect((await notebook.list({ scope })).notes).toEqual([])
    } finally {
      await host.deactivate()
    }
  })
})

runMemoryProviderContractTests({
  name: 'Memory Notebook fixture: notebook, embeddings ready',
  runner: { describe, it },
  createProvider: contractProvider(NOTEBOOK_KEY, true),
})

runMemoryProviderContractTests({
  name: 'Memory Notebook fixture: notebook, lexical only',
  runner: { describe, it },
  createProvider: contractProvider(NOTEBOOK_KEY, false),
})

runMemoryProviderContractTests({
  name: 'Memory Notebook fixture: handbook',
  runner: { describe, it },
  readOnly: true,
  readOnlySearchQuery: 'handbook',
  createProvider: contractProvider(HANDBOOK_KEY, true),
})
