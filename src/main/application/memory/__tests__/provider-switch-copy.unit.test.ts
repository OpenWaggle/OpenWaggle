import { fromPartial } from '@total-typescript/shoehorn'
import type { MemoryNotesCopyRequest } from '@shared/types/memory-notes-page'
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
import { isNoteId, NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import { COMB_PROVIDER_KEY } from '../../../domain/memory/note-provider-ids'
import { EnvironmentIdentity } from '../../../ports/environment-identity'
import { MemoryProvider, type MemoryProviderShape } from '../../../ports/memory-provider'
import { SettingsService } from '../../../services/settings-service'
import { copyMemoryNotes, countProviderNotes } from '../provider-switch-copy'
import { coordinator, extensionNote } from './memory-coordinator.test-support'
import { userPage, VAULT_PROVIDER_KEY } from './read-only-notes.test-support'

const OTHER_KEY = 'ext:notes-db/main'

function layerFor(provider: MemoryProviderShape, settings: Partial<Settings> = {}) {
  return Layer.mergeAll(
    Layer.succeed(MemoryProvider, provider),
    Layer.succeed(EnvironmentIdentity, { current: () => Effect.succeed('env-here') }),
    Layer.succeed(
      SettingsService,
      fromPartial({ get: () => Effect.succeed({ ...DEFAULT_SETTINGS, ...settings }) }),
    ),
  )
}

function copy(
  provider: MemoryProviderShape,
  request: MemoryNotesCopyRequest,
  settings: Partial<Settings> = {},
) {
  const bytes = (length: number) => new Uint8Array(length).fill(7)
  return Effect.runPromise(
    copyMemoryNotes(request, NOW, bytes).pipe(Effect.provide(layerFor(provider, settings))),
  )
}

const TO_VAULT = { from: COMB_PROVIDER_KEY, to: VAULT_PROVIDER_KEY }
const TO_COMB = { from: VAULT_PROVIDER_KEY, to: COMB_PROVIDER_KEY }

describe('copyMemoryNotes (#622 decisions 5 and 24, ADR 0097)', () => {
  it("saves Comb's Personal notes into the extension provider with their fields, and leaves Comb as it was", async () => {
    const pinned = testNote({ text: 'Answers in Spanish', confirmedByUserAt: NOW })
    const onDemand = testNote({ text: 'Booking reference QX7K2P', load: 'on-demand' })
    const imported = testNote({ text: 'Prefers tea', importedFrom: 'Hermes USER.md' })
    const host = coordinator({ comb: [pinned, onDemand, imported], [VAULT_PROVIDER_KEY]: [] })

    const report = await copy(host.provider, TO_VAULT)

    expect(report).toEqual({
      copied: 3,
      skipped: 0,
      failed: [],
      unpinned: [],
      shortened: [],
      unread: [],
    })
    expect(host.saves.map((save) => [save.providerKey, save.scope])).toEqual([
      [VAULT_PROVIDER_KEY, PERSONAL_NOTES],
      [VAULT_PROVIDER_KEY, PERSONAL_NOTES],
      [VAULT_PROVIDER_KEY, PERSONAL_NOTES],
    ])
    expect(host.notesOf(VAULT_PROVIDER_KEY)).toEqual([pinned, onDemand, imported])
    expect(host.notesOf(COMB_PROVIDER_KEY)).toEqual([pinned, onDemand, imported])
  })

  it('lists a note OpenWaggle had to shorten as shortened, and copies it as read', async () => {
    const whole = extensionNote('Whole.md', { text: 'Fits whole' })
    const cut = extensionNote('Long.md', { text: `${'x'.repeat(299)}…`, shortened: true })
    const host = coordinator({ comb: [], [VAULT_PROVIDER_KEY]: [whole, cut] })

    const report = await copy(host.provider, TO_COMB)

    expect(report.copied).toBe(2)
    expect(report.shortened).toEqual([{ noteId: `${VAULT_PROVIDER_KEY}:Long.md`, text: cut.text }])
    expect(host.saves.every((save) => save.note.shortened === undefined)).toBe(true)
  })

  it('skips what the target already holds, by ID or by text and details, so a second copy copies nothing twice', async () => {
    const tea = testNote({ text: 'Prefers tea' })
    const porto = testNote({ text: 'Lives in Porto', details: 'Since 2024.' })
    const sameText = extensionNote('Porto.md', { text: 'Lives in Porto', details: 'Since 2024.' })
    const otherDetails = testNote({ text: 'Lives in Porto', details: 'Near the river.' })
    const host = coordinator({
      comb: [tea, porto, otherDetails],
      [VAULT_PROVIDER_KEY]: [sameText],
    })

    const first = await copy(host.provider, TO_VAULT)
    const again = await copy(host.provider, TO_VAULT)

    expect(first).toMatchObject({ copied: 2, skipped: 1, failed: [] })
    expect(again).toMatchObject({ copied: 0, skipped: 3, failed: [] })
    expect(host.notesOf(VAULT_PROVIDER_KEY).map((note) => note.id)).toEqual([
      'Porto.md',
      tea.id,
      otherDetails.id,
    ])
  })

  it('copies an extension note into Comb under a new Comb ID with its own fields, and a Comb note back under its first ID', async () => {
    const page = extensionNote('Journal/Deploys.md', {
      environmentId: VAULT_PROVIDER_KEY,
      text: 'Deploys go through staging first',
      details: 'Said in the release chat.',
      load: 'on-demand',
      generatedBy: 'user',
      expiresAt: NOW + 1000,
      folder: 'Journal',
      openUrl: 'obsidian://open?file=Journal%2FDeploys',
    })
    const fromComb = testNote({ text: 'Answers in Spanish' })
    const host = coordinator({ comb: [], [VAULT_PROVIDER_KEY]: [page, fromComb] })

    const report = await copy(host.provider, TO_COMB)

    expect(report).toMatchObject({ copied: 2, failed: [] })
    const [copiedPage, copiedBack] = host.notesOf(COMB_PROVIDER_KEY)
    expect(copiedBack).toEqual({ ...fromComb, environmentId: 'env-here' })
    expect(isNoteId(copiedPage?.id ?? '')).toBe(true)
    const { id: _id, folder: _folder, openUrl: _openUrl, ...fields } = page
    expect(copiedPage).toEqual({ ...fields, id: copiedPage?.id, environmentId: 'env-here' })
    expect(copiedPage).not.toHaveProperty('providerKey')
  })

  it('never copies or counts a read-only note', async () => {
    const travel = userPage()
    const raw = { ...travel, id: NoteId('Travel.md') }
    const own = extensionNote('Own.md', { text: 'Uses bun' })
    const host = coordinator({ comb: [], [VAULT_PROVIDER_KEY]: [raw, own] })
    const layer = layerFor(host.provider)

    expect(
      await Effect.runPromise(Effect.provide(countProviderNotes(VAULT_PROVIDER_KEY), layer)),
    ).toEqual({ kind: 'counted', notes: 1 })
    const report = await copy(host.provider, TO_COMB)

    expect(report).toMatchObject({ copied: 1, skipped: 0 })
    expect(host.notesOf(COMB_PROVIDER_KEY).map((note) => note.text)).toEqual(['Uses bun'])
  })

  it('copies a pinned note that would take the target past the always-loaded limit as on demand, and says so', async () => {
    const spanish = testNote({ text: 'Answers in Spanish' })
    const long = testNote({ text: 'x'.repeat(290) })
    // Expired, so it loads nowhere and takes nothing from the limit: it stays pinned.
    const expired = testNote({ text: 'y'.repeat(250), expiresAt: YESTERDAY })
    // Every provider that is on shares the limit, so a third provider's note counts too.
    const elsewhere = extensionNote('Big.md', { text: 'w'.repeat(290) })
    const host = coordinator({
      comb: [spanish, long, expired],
      [VAULT_PROVIDER_KEY]: ['Z1.md', 'Z2.md', 'Z3.md'].map((id) =>
        extensionNote(id, { text: 'z'.repeat(290) }),
      ),
      [OTHER_KEY]: [elsewhere],
    })

    const report = await copy(host.provider, TO_VAULT, { memoryAlwaysLoadedLimit: 400 })

    expect(report.copied).toBe(3)
    expect(report.unpinned).toEqual([
      { noteId: spanish.id, text: spanish.text },
      { noteId: long.id, text: long.text },
    ])
    expect(
      host.notesOf(VAULT_PROVIDER_KEY).map((note) => [note.text.slice(0, 1), note.load]),
    ).toEqual([
      ['z', 'always'],
      ['z', 'always'],
      ['z', 'always'],
      ['A', 'on-demand'],
      ['x', 'on-demand'],
      ['y', 'always'],
    ])
    expect(host.notesOf(COMB_PROVIDER_KEY).every((note) => note.load === 'always')).toBe(true)
  })

  it('reports a note the target refused and copies the rest', async () => {
    const [one, two, three] = [
      testNote({ text: 'One' }),
      testNote({ text: 'Two' }),
      testNote({ text: 'Three' }),
    ]
    const host = coordinator(
      { comb: [one, two, three], [VAULT_PROVIDER_KEY]: [] },
      { [VAULT_PROVIDER_KEY]: { refuse: new Set(['Two']) } },
    )

    const report = await copy(host.provider, TO_VAULT)

    expect(report).toEqual({
      copied: 2,
      skipped: 0,
      failed: [{ noteId: two.id, text: 'Two', reason: 'Refused Two.' }],
      unpinned: [],
      shortened: [],
      unread: [],
    })
    expect(host.notesOf(VAULT_PROVIDER_KEY).map((note) => note.text)).toEqual(['One', 'Three'])
  })

  it('names a source it cannot read, and fails every note when the target cannot be read', async () => {
    const note = testNote({ text: 'Prefers tea' })
    const unreadSource = coordinator(
      { comb: [note], [VAULT_PROVIDER_KEY]: [] },
      { comb: { unreadable: 'The drive is gone.' } },
    )
    const skippedTarget = coordinator(
      { comb: [note], [VAULT_PROVIDER_KEY]: [] },
      { [VAULT_PROVIDER_KEY]: { skipped: 'It took too long.' } },
    )

    expect(await copy(unreadSource.provider, TO_VAULT)).toMatchObject({
      copied: 0,
      unread: [{ scope: PERSONAL_NOTES, reason: 'The drive is gone.' }],
    })
    expect(await copy(skippedTarget.provider, TO_VAULT)).toMatchObject({
      copied: 0,
      failed: [{ noteId: note.id, text: 'Prefers tea', reason: 'It took too long.' }],
    })
    expect(skippedTarget.saves).toEqual([])
  })

  it('copies nothing between a provider and itself, and reads no provider for it', async () => {
    const host = coordinator({ comb: [testNote()] })

    expect(await copy(host.provider, { from: 'comb', to: 'comb' })).toEqual({
      copied: 0,
      skipped: 0,
      failed: [],
      unpinned: [],
      shortened: [],
      unread: [],
    })
    expect(host.saves).toEqual([])
  })

  it('reports Memory as unavailable without a provider, and when settings cannot be read', async () => {
    const noProvider = await Effect.runPromise(
      copyMemoryNotes(TO_VAULT, NOW).pipe(
        Effect.provide(
          Layer.succeed(
            SettingsService,
            fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) }),
          ),
        ),
      ),
    )
    const brokenSettings = await Effect.runPromise(
      copyMemoryNotes(TO_VAULT, NOW).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(MemoryProvider, coordinator({ comb: [] }).provider),
            Layer.succeed(
              SettingsService,
              fromPartial({ get: () => Effect.fail(new Error('The database is locked.')) }),
            ),
          ),
        ),
      ),
    )

    expect(noProvider.unread).toEqual([
      { scope: PERSONAL_NOTES, reason: 'Memory is not available here.' },
    ])
    expect(brokenSettings.unread).toEqual([
      { scope: PERSONAL_NOTES, reason: 'The database is locked.' },
    ])
  })
})

describe('countProviderNotes', () => {
  it("counts one provider's Personal notes, expired ones included, and says why it cannot", async () => {
    const host = coordinator(
      {
        comb: [testNote(), testNote({ load: 'on-demand' }), testNote({ expiresAt: YESTERDAY })],
        [VAULT_PROVIDER_KEY]: [extensionNote('A.md')],
        [OTHER_KEY]: [],
      },
      { [OTHER_KEY]: { skipped: 'It is not ready.' } },
    )
    const count = (key: string) =>
      Effect.runPromise(Effect.provide(countProviderNotes(key), layerFor(host.provider)))

    expect(await count(COMB_PROVIDER_KEY)).toEqual({ kind: 'counted', notes: 3 })
    expect(await count(VAULT_PROVIDER_KEY)).toEqual({ kind: 'counted', notes: 1 })
    expect(await count(OTHER_KEY)).toEqual({ kind: 'unavailable', reason: 'It is not ready.' })
    expect(await Effect.runPromise(countProviderNotes(COMB_PROVIDER_KEY))).toEqual({
      kind: 'unavailable',
      reason: 'Memory is not available here.',
    })
  })

  it('works over a real Comb provider', async () => {
    const comb = await testComb()
    await comb.save(testNote())
    const count = await Effect.runPromise(
      Effect.provide(countProviderNotes(COMB_PROVIDER_KEY), layerFor(comb.provider)),
    )
    expect(count).toEqual({ kind: 'counted', notes: 1 })
  })
})
