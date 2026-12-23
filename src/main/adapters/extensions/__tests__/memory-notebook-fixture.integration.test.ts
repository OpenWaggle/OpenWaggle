import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { runMemoryProviderContractTests } from '@openwaggle/extension-sdk/testing'
import { validateExtensionManifest } from '@openwaggle/extension-sdk/validation'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DiscoveredExtensionPackage } from '../../../extensions/types'
import {
  fakeEmbeddings,
  HANDBOOK_KEY,
  installMemoryNotebookFixture,
  MEMORY_NOTEBOOK_ID,
  memoryNotebookHost,
  NOTEBOOK_KEY,
} from './memory-notebook-fixture.test-support'

const SIGNAL = new AbortController().signal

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
        expect(entry.openUrlSchemes).toEqual(['obsidian'])
      }
      const handbook = await host.provider(HANDBOOK_KEY)
      expect(handbook.setLoad).toBeUndefined()
      const { notes } = await handbook.list({ signal: SIGNAL, scope: { kind: 'personal' } })
      expect(notes.every((note) => note.folder !== undefined && note.openUrl !== undefined)).toBe(
        true,
      )
      // Hidden QA: without times the Memory page read them as changed in 1970.
      expect(
        notes.every(
          (note) => (note.updatedAt ?? 0) >= (note.createdAt ?? Number.POSITIVE_INFINITY),
        ),
      ).toBe(true)
      expect(notes.every((note) => (note.createdAt ?? 0) > Date.UTC(2026, 0, 1))).toBe(true)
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
      await notebook.save({
        signal: SIGNAL,
        scope,
        note: { ...base, id: 'a', text: 'Lisbon flight on Friday' },
      })
      await notebook.save({
        signal: SIGNAL,
        scope,
        note: { ...base, id: 'b', text: 'Lisbon hotel near the river' },
      })

      const ranked = await notebook.search({ signal: SIGNAL, scope, query: 'Lisbon flight' })
      expect(ranked.results.map((result) => result.note.id).sort()).toEqual(['a', 'b'])
      expect(embeddings.state.embedCalls).toBeGreaterThan(0)

      embeddings.state.available = false
      const calls = embeddings.state.embedCalls
      const lexical = await notebook.search({ signal: SIGNAL, scope, query: 'river' })
      expect(lexical.results.map((result) => result.note.id)).toEqual(['b'])
      expect(embeddings.state.embedCalls).toBe(calls)
    } finally {
      await host.deactivate()
    }
  })

  it('tells OpenWaggle when the settings section resets the notebook, with no polling', async () => {
    await host.activate()
    try {
      const notebook = await host.provider(NOTEBOOK_KEY)
      if (notebook.readOnly === true) throw new Error('The notebook must be read-write.')
      const scope = { kind: 'personal' } as const
      await notebook.save({
        signal: SIGNAL,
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
      // What Reset notebook does in the settings section's frame, on the same database: both
      // calls go through the broker, which authorizes `notifyChanged` by the manifest's
      // `contributions.memoryProviders`, with no `capabilities` entry for it.
      const frame = host.settingsSectionSdk()
      expect(
        extensionPackage.manifest?.capabilities?.map((capability) => capability.id).sort(),
      ).toEqual(['openwaggle.embeddings', 'openwaggle.sqlite'])
      const db = await frame.sqlite?.open('notes')
      if (db === undefined) throw new Error('The frame has no sqlite.')
      await db.transaction([{ sql: 'DELETE FROM notes' }])
      await frame.memory.notifyChanged('notebook')

      expect(host.events).toEqual([
        { kind: 'notes-changed', key: NOTEBOOK_KEY, extensionId: MEMORY_NOTEBOOK_ID },
      ])
      expect((await notebook.list({ signal: SIGNAL, scope })).notes).toEqual([])
    } finally {
      await host.deactivate()
    }
  })

  it('notifies from a frame only for the extension own providers', async () => {
    await host.activate()
    try {
      const frame = host.settingsSectionSdk()
      host.events.length = 0

      await frame.memory.notifyChanged()
      expect(host.events.map((event) => event.key)).toEqual([NOTEBOOK_KEY, HANDBOOK_KEY])

      // A provider the extension does not have, such as another extension's, is a no-op.
      host.events.length = 0
      await frame.memory.notifyChanged('somebody-elses')
      expect(host.events).toEqual([])
    } finally {
      await host.deactivate()
    }
  })

  it('keeps the main module database working when a frame closes its handle', async () => {
    await host.activate()
    try {
      const notebook = await host.provider(NOTEBOOK_KEY)
      if (notebook.readOnly === true) throw new Error('The notebook must be read-write.')
      const scope = { kind: 'personal' } as const
      const db = await host.settingsSectionSdk().sqlite?.open('notes')
      if (db === undefined) throw new Error('The frame has no sqlite.')

      await db.close()

      await expect(db.query('SELECT 1')).rejects.toThrow(/unknown or closed/u)
      await notebook.save({
        signal: SIGNAL,
        scope,
        note: {
          id: 'after-close',
          text: 'Saved after the frame closed its handle',
          load: 'on-demand',
          createdAt: 1,
          updatedAt: 1,
          generatedBy: 'agent',
        },
      })
      expect((await notebook.list({ signal: SIGNAL, scope })).notes.map((note) => note.id)).toEqual(
        ['after-close'],
      )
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
