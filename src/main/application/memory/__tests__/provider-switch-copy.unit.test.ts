import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import {
  NOW,
  testComb,
  testNote,
  YESTERDAY,
} from '../../../adapters/memory/__tests__/comb-test-support'
import { testVault } from '../../../adapters/memory/__tests__/vault-test-support'
import { type Note, type NoteScope, PERSONAL_NOTES } from '../../../domain/memory/note'
import { MemoryProviderError, type MemoryProviderShape } from '../../../ports/memory-provider'
import { MemoryProviders } from '../../../ports/memory-providers'
import { SettingsService } from '../../../services/settings-service'
import {
  copyMemoryNotes,
  copyNotesBetween,
  countCopyableNotes,
  memoryProviderNotesCount,
} from '../provider-switch-copy'
import { recordingProvider, userPage } from './read-only-pages.test-support'

const MINUTE_MS = 60_000
let minute = 0

/** A Comb note at a whole minute, since a vault page keeps its times to the minute. */
function wholeMinuteNote(overrides: Partial<Note> = {}) {
  minute += 1
  const at = Date.UTC(2026, 11, 15, 9) + minute * MINUTE_MS
  return testNote({ createdAt: at, updatedAt: at, ...overrides })
}

const PROJECT_PATH = '/work/openwaggle'
const PROJECT: NoteScope = { kind: 'project', projectPath: PROJECT_PATH }

function copy(from: MemoryProviderShape, to: MemoryProviderShape, limitTokens = 800) {
  return Effect.runPromise(
    copyNotesBetween({ from, to, scopes: [PERSONAL_NOTES], limitTokens, now: NOW }),
  )
}

function list(provider: MemoryProviderShape, scope: NoteScope = PERSONAL_NOTES) {
  return Effect.runPromise(provider.list({ scope, expiry: 'all' })).then(({ notes }) => notes)
}

/** A provider over `notes` per scope that refuses to save the notes `refuse` names. */
function inMemoryProvider(
  initial: readonly Note[] = [],
  options: { readonly refuse?: ReadonlySet<string>; readonly unreadable?: boolean } = {},
) {
  const held = [...initial]
  const provider: MemoryProviderShape = {
    kind: 'comb',
    save: (request) =>
      options.refuse?.has(request.note.id)
        ? Effect.fail(new MemoryProviderError('invalid', `Refused ${request.note.text}.`))
        : Effect.sync(() => {
            held.push(request.note)
            return { note: request.note, replaced: [] }
          }),
    list: () =>
      options.unreadable
        ? Effect.fail(new MemoryProviderError('unavailable', 'The drive is gone.'))
        : Effect.sync(() => ({ notes: [...held] })),
    search: () => Effect.succeed({ results: [] }),
    delete: () => Effect.succeed({ deleted: [] }),
    listBySourceSession: () => Effect.succeed({ notes: [] }),
  }
  return { provider, held }
}

describe('copying notes when the user switches provider (#622 decisions 5 and 24)', () => {
  it('copies every Comb note into the vault with its fields, a pinned one as an always-loaded page, and leaves Comb as it was', async () => {
    const comb = await testComb()
    const vault = await testVault()
    const pinned = wholeMinuteNote({
      text: 'Answers in Spanish',
      details: 'Even when the user writes in English.',
      confirmedByUserAt: NOW,
    })
    const onDemand = wholeMinuteNote({ text: 'Booking reference QX7K2P', load: 'on-demand' })
    const expiring = wholeMinuteNote({
      text: 'In Lisbon this week',
      expiresAt: Date.UTC(2027, 0, 11),
    })
    for (const note of [pinned, onDemand, expiring]) await comb.save(note)
    const before = await list(comb.provider)

    const report = await copy(comb.provider, vault.provider)

    expect(report).toEqual({ copied: 3, skipped: 0, failed: [], unpinned: [], unread: [] })
    expect(await vault.list()).toEqual([pinned, onDemand, expiring])
    expect(await vault.read('OpenWaggle/Answers in Spanish.md')).toContain('openwaggle: always')
    expect(await vault.list({ load: 'always' })).toEqual([pinned, expiring])
    expect(await list(comb.provider)).toEqual(before)
  })

  it('skips the notes the target already holds by ID, so a second copy copies nothing twice', async () => {
    const comb = await testComb()
    const vault = await testVault()
    await comb.save(testNote({ text: 'Prefers tea' }))
    await comb.save(testNote({ text: 'Lives in Porto', load: 'on-demand' }))

    await copy(comb.provider, vault.provider)
    const again = await copy(comb.provider, vault.provider)

    expect(again).toMatchObject({ copied: 0, skipped: 2, failed: [] })
    expect(await vault.files()).toEqual([
      'OpenWaggle/Lives in Porto.md',
      'OpenWaggle/Prefers tea.md',
    ])
  })

  it("copies only the agent's own pages from the vault, never a page the user wrote", async () => {
    const vault = await testVault()
    const comb = await testComb()
    await vault.write('Travel.md', '---\nopenwaggle: always\n---\nWindow seat, always.\n')
    await vault.write('Journal/Monday.md', 'Long walk.')
    const agentPage = wholeMinuteNote({ text: 'Answers in Spanish' })
    await vault.save(agentPage)

    const report = await copy(vault.provider, comb.provider)

    expect(report).toMatchObject({ copied: 1, skipped: 0, failed: [] })
    expect(await list(comb.provider)).toEqual([agentPage])
    expect(await vault.read('Travel.md')).toBe(
      '---\nopenwaggle: always\n---\nWindow seat, always.\n',
    )
  })

  it("keeps every field both ways, Comb to the vault's page layout and back", async () => {
    const comb = await testComb()
    const vault = await testVault()
    const back = await testComb()
    const note = wholeMinuteNote({
      text: 'Confirmed: deploys go through staging first.',
      details: 'Said in the release chat.\n\n- see [[Travel]]',
      load: 'on-demand',
      generatedBy: 'user',
      createdAt: Date.UTC(2026, 11, 14, 8),
      confirmedByUserAt: Date.UTC(2026, 11, 15, 10),
      expiresAt: Date.UTC(2027, 0, 11, 18),
    })
    await comb.save(note)

    await copy(comb.provider, vault.provider)
    const page = await vault.read('OpenWaggle/Confirmed deploys go through staging first.md')
    await copy(vault.provider, back.provider)

    expect(await vault.list()).toEqual([note])
    expect(page).toMatch(/^memory-confirmed: \S+$/m)
    expect(page).toMatch(/^memory-author: user$/m)
    expect(page).toContain('---\nConfirmed: deploys go through staging first.\n\nSaid in')
    expect(page).not.toMatch(/^(description|generated|verified|x-openwaggle-id):/m)
    expect(await list(back.provider)).toEqual([note])
  })

  it('keeps where an imported note came from both ways', async () => {
    const comb = await testComb()
    const vault = await testVault()
    const back = await testComb()
    const { sourceSessionId: _none, ...rest } = wholeMinuteNote({
      text: 'Prefers answers in British English',
      load: 'on-demand',
      generatedBy: 'user',
    })
    const note: Note = { ...rest, importedFrom: 'Hermes USER.md' }
    await comb.save(note)

    await copy(comb.provider, vault.provider)
    const page = await vault.read('OpenWaggle/Prefers answers in British English.md')
    await copy(vault.provider, back.provider)

    expect(page).toMatch(/^memory-imported-from: Hermes USER\.md$/m)
    expect(await vault.list()).toEqual([note])
    expect(await list(back.provider)).toEqual([note])
  })

  it('copies a pinned note that would take the target past the always-loaded limit as on demand, and says so', async () => {
    const source = inMemoryProvider([
      testNote({ text: 'Answers in Spanish' }),
      testNote({ text: 'x'.repeat(250) }),
      // Expired, so it loads nowhere and takes nothing from the limit: it stays pinned.
      testNote({ text: 'y'.repeat(250), expiresAt: YESTERDAY }),
    ])
    const target = inMemoryProvider([testNote({ text: 'z'.repeat(250) })])

    const report = await copy(source.provider, target.provider, 200)

    const [spanish, long, expired] = await list(source.provider)
    expect(report.copied).toBe(3)
    expect(report.unpinned).toEqual([{ noteId: long?.id, text: long?.text }])
    expect(target.held.map((note) => [note.text.slice(0, 1), note.load])).toEqual([
      ['z', 'always'],
      ['A', 'always'],
      ['x', 'on-demand'],
      ['y', 'always'],
    ])
    expect(spanish?.load).toBe('always')
    expect(expired?.load).toBe('always')
  })

  it('reports a note the target refused and copies the rest', async () => {
    const [first, refused, last] = [
      testNote({ text: 'One' }),
      testNote({ text: 'Two' }),
      testNote({ text: 'Three' }),
    ]
    if (!first || !refused || !last) throw new Error('No notes')
    const source = inMemoryProvider([first, refused, last])
    const target = inMemoryProvider([], { refuse: new Set([refused.id]) })

    const report = await copy(source.provider, target.provider)

    expect(report).toEqual({
      copied: 2,
      skipped: 0,
      failed: [{ noteId: refused.id, text: 'Two', reason: 'Refused Two.' }],
      unpinned: [],
      unread: [],
    })
    expect(target.held.map((note) => note.text)).toEqual(['One', 'Three'])
  })

  it('names a set the source cannot read, and fails every note of a set the target cannot read', async () => {
    const note = testNote({ text: 'Prefers tea' })
    const unreadSource = inMemoryProvider([note], { unreadable: true })
    const unreadTarget = inMemoryProvider([], { unreadable: true })

    expect(await copy(unreadSource.provider, inMemoryProvider().provider)).toMatchObject({
      copied: 0,
      unread: [{ scope: PERSONAL_NOTES, reason: 'The drive is gone.' }],
    })
    expect(await copy(inMemoryProvider([note]).provider, unreadTarget.provider)).toMatchObject({
      copied: 0,
      failed: [{ noteId: note.id, text: 'Prefers tea', reason: 'The drive is gone.' }],
    })
  })

  it('counts the notes a copy would take, never the pages the user wrote', async () => {
    const { provider } = recordingProvider([
      userPage(),
      testNote(),
      testNote({ load: 'on-demand' }),
    ])
    const unreadable = inMemoryProvider([], { unreadable: true }).provider

    expect(await Effect.runPromise(countCopyableNotes(provider, [PERSONAL_NOTES]))).toEqual({
      kind: 'counted',
      notes: 2,
    })
    expect(await Effect.runPromise(countCopyableNotes(unreadable, [PERSONAL_NOTES]))).toEqual({
      kind: 'unavailable',
      reason: 'The drive is gone.',
    })
  })
})

describe('the copy the Session Host runs for Settings > Memory', () => {
  async function harness(settings: Partial<Settings>) {
    const comb = await testComb()
    const vault = await testVault()
    const layer = Layer.mergeAll(
      Layer.succeed(MemoryProviders, {
        byChoice: { comb: comb.provider, vault: vault.provider },
      }),
      Layer.succeed(
        SettingsService,
        fromPartial({ get: () => Effect.succeed({ ...DEFAULT_SETTINGS, ...settings }) }),
      ),
    )
    const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof layer>>) =>
      Effect.runPromise(Effect.provide(effect, layer))
    return { comb, vault, run }
  }

  it('copies Personal notes and the notes of each project that keeps its own, under the limit Settings names', async () => {
    const { comb, vault, run } = await harness({
      memoryAlwaysLoadedLimit: 400,
      memoryByProject: { [PROJECT_PATH]: { keepProjectNotes: true } },
    })
    await comb.save(testNote({ text: 'Prefers tea' }))
    await comb.save(testNote({ text: 'Uses bun' }), { scope: PROJECT })

    expect(await run(memoryProviderNotesCount('comb'))).toEqual({ kind: 'counted', notes: 2 })
    const report = await run(copyMemoryNotes({ from: 'comb', to: 'vault' }, NOW))

    expect(report).toMatchObject({ copied: 2, skipped: 0, failed: [], unread: [] })
    expect(await vault.files()).toEqual([
      'OpenWaggle/Prefers tea.md',
      'OpenWaggle/Projects/openwaggle/Uses bun.md',
    ])
    expect(await readFile(path.join(vault.vault, 'OpenWaggle/Prefers tea.md'), 'utf8')).toContain(
      'memory-source: chat-1',
    )
  })

  it('copies nothing when the user picks the provider already in use', async () => {
    const { comb, run } = await harness({})
    await comb.save(testNote())

    expect(await run(copyMemoryNotes({ from: 'comb', to: 'comb' }, NOW))).toEqual({
      copied: 0,
      skipped: 0,
      failed: [],
      unpinned: [],
      unread: [],
    })
  })
})
