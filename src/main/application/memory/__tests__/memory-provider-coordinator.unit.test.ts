import type { MemoryProvidersEnabled } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import type { CoordinatedMemoryProvider } from '../../../ports/memory-providers'
import { createMemoryProviderCoordinator } from '../memory-provider-coordinator'
import { withSecretScrubbing } from '../secret-scrubbing-memory-provider'
import { inMemoryProvider, testNote } from './memory-providers.test-support'

const COMB_ID = 'n_01kcm3x5r0a1b2c3d4e5f6g7h8'
const NEW_ID = 'n_01kcm3x5r0a1b2c3d4e5f6g7h9'
const VAULT = 'ext:obsidian/vault'
const NOTION = 'ext:notion/pages'

function coordinator(
  extensions: readonly CoordinatedMemoryProvider[],
  choices: { enabled?: MemoryProvidersEnabled; destination?: string } = {},
  options: { consent?: boolean } = {},
) {
  const comb = inMemoryProvider({
    key: 'comb',
    name: 'Comb',
    notes: [testNote(COMB_ID, 'Answers in Spanish.')],
  })
  const made = createMemoryProviderCoordinator({
    comb: comb.coordinated,
    extensions: () => extensions,
    choices: () =>
      Effect.succeed({
        memoryProvidersEnabled: choices.enabled ?? {},
        memorySaveDestination: choices.destination ?? 'comb',
      }),
    ...(options.consent === undefined
      ? {}
      : { cloudConsent: { allows: () => Effect.succeed(options.consent === true) } }),
  })
  return { ...made, comb }
}

describe('the Memory provider coordinator (ADR 0097)', () => {
  it('lists Comb with every extension provider that is on, each note attributed', async () => {
    const vault = inMemoryProvider({
      key: VAULT,
      name: 'Vault',
      readOnly: true,
      notes: [testNote(`${VAULT}:Travel.md`, 'Window seat.', { readOnly: true })],
    })
    const off = inMemoryProvider({ key: NOTION, notes: [testNote(`${NOTION}:x`, 'Hidden.')] })
    const { provider } = coordinator([vault.coordinated, off.coordinated], {
      enabled: { [VAULT]: true },
    })

    const { notes, skipped } = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))

    expect(notes.map((note) => [note.id, note.providerKey])).toEqual([
      [COMB_ID, 'comb'],
      [`${VAULT}:Travel.md`, VAULT],
    ])
    expect(skipped).toBeUndefined()
  })

  it('leaves out a provider that fails, saying so, and fails only when every one does', async () => {
    const broken = inMemoryProvider({ key: VAULT, name: 'Vault', failing: 'Vault did not answer.' })
    const { provider } = coordinator([broken.coordinated], { enabled: { [VAULT]: true } })

    const listed = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))
    expect(listed.notes.map((note) => note.id)).toEqual([COMB_ID])
    expect(listed.skipped).toEqual([
      { providerKey: VAULT, name: 'Vault', reason: 'Vault did not answer.' },
    ])

    const alone = coordinator([broken.coordinated], {
      enabled: { [VAULT]: true, comb: false },
      destination: VAULT,
    })
    await expect(Effect.runPromise(alone.provider.list({ scope: PERSONAL_NOTES }))).rejects.toThrow(
      'Vault did not answer.',
    )
  })

  it('takes each provider’s best match in turn and keeps to the limit', async () => {
    const vault = inMemoryProvider({
      key: VAULT,
      notes: [testNote(`${VAULT}:a`, 'Spanish class'), testNote(`${VAULT}:b`, 'Spanish books')],
    })
    const { provider } = coordinator([vault.coordinated], { enabled: { [VAULT]: true } })

    const { results } = await Effect.runPromise(
      provider.search({ scope: PERSONAL_NOTES, query: 'spanish', limit: 2 }),
    )

    expect(results.map((result) => result.note.id)).toEqual([COMB_ID, `${VAULT}:a`])
  })

  it('searches one provider when asked', async () => {
    const vault = inMemoryProvider({ key: VAULT, notes: [testNote(`${VAULT}:a`, 'Spanish class')] })
    const { provider } = coordinator([vault.coordinated], { enabled: { [VAULT]: true } })

    const { results } = await Effect.runPromise(
      provider.search({ scope: PERSONAL_NOTES, query: 'spanish', providerKey: VAULT }),
    )

    expect(results.map((result) => result.note.id)).toEqual([`${VAULT}:a`])
  })

  it('saves a new note to the write destination and an edit where the note lives', async () => {
    const notion = inMemoryProvider({ key: NOTION })
    const { provider, comb } = coordinator([notion.coordinated], {
      enabled: { [NOTION]: true },
      destination: NOTION,
    })

    const saved = await Effect.runPromise(
      provider.save({ scope: PERSONAL_NOTES, note: testNote(NEW_ID, 'Prefers tea.') }),
    )
    await Effect.runPromise(
      provider.save({
        scope: PERSONAL_NOTES,
        note: testNote(COMB_ID, 'Answers in Portuguese.'),
      }),
    )

    expect(saved.note).toMatchObject({ id: `${NOTION}:${NEW_ID}`, providerKey: NOTION })
    expect([...notion.held.keys()]).toEqual([`${NOTION}:${NEW_ID}`])
    expect(comb.held.get(COMB_ID)?.text).toBe('Answers in Portuguese.')
    expect(provider.kind).toBe('extension')
  })

  it('gives a copied note a Comb ID, and removes what it replaces in another provider', async () => {
    const notion = inMemoryProvider({ key: NOTION, notes: [testNote(`${NOTION}:old`, 'Old.')] })
    const { provider, comb } = coordinator([notion.coordinated], { enabled: { [NOTION]: true } })

    const saved = await Effect.runPromise(
      provider.save({
        scope: PERSONAL_NOTES,
        note: testNote(`${NOTION}:old`, 'New.', { providerKey: NOTION }),
        providerKey: 'comb',
        replaces: [NoteId(`${NOTION}:old`)],
      }),
    )

    expect(saved.note.id).toMatch(/^n_/u)
    expect(saved.replaced).toEqual([`${NOTION}:old`])
    expect(comb.held.has(saved.note.id)).toBe(true)
    expect(notion.held.size).toBe(0)
  })

  it('refuses to change a read-only provider’s notes', async () => {
    const vault = inMemoryProvider({
      key: VAULT,
      name: 'Vault',
      readOnly: true,
      notes: [testNote(`${VAULT}:a`, 'Mine.')],
    })
    const { provider } = coordinator([vault.coordinated], { enabled: { [VAULT]: true } })

    await expect(
      Effect.runPromise(provider.delete({ scope: PERSONAL_NOTES, ids: [NoteId(`${VAULT}:a`)] })),
    ).rejects.toThrow('Vault is read-only')
    await expect(
      Effect.runPromise(
        provider.save({ scope: PERSONAL_NOTES, note: testNote(`${VAULT}:a`, 'Changed.') }),
      ),
    ).rejects.toThrow('Vault is read-only')
    expect(vault.held.get(`${VAULT}:a`)?.text).toBe('Mine.')
  })

  it('deletes each note from the provider that holds it', async () => {
    const notion = inMemoryProvider({ key: NOTION, notes: [testNote(`${NOTION}:x`, 'X.')] })
    const { provider, comb } = coordinator([notion.coordinated], { enabled: { [NOTION]: true } })

    const { deleted } = await Effect.runPromise(
      provider.delete({ scope: PERSONAL_NOTES, ids: [NoteId(COMB_ID), NoteId(`${NOTION}:x`)] }),
    )

    expect(deleted).toEqual([COMB_ID, `${NOTION}:x`])
    expect(comb.held.size + notion.held.size).toBe(0)
  })

  it('pins a Comb note by saving it with the new load kind', async () => {
    const { provider, comb } = coordinator([])

    await Effect.runPromise(
      provider.setLoad?.({ scope: PERSONAL_NOTES, id: NoteId(COMB_ID), load: 'on-demand' }) ??
        Effect.void,
    )

    expect(comb.held.get(COMB_ID)?.load).toBe('on-demand')
  })

  it('skips a cloud provider until its consent allows it', async () => {
    const cloud = inMemoryProvider({
      key: NOTION,
      name: 'Notion',
      storageKind: 'cloud',
      notes: [testNote(`${NOTION}:x`, 'X.')],
    })
    const { provider } = coordinator(
      [cloud.coordinated],
      { enabled: { [NOTION]: true } },
      {
        consent: false,
      },
    )

    const listed = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))

    expect(listed.notes.map((note) => note.id)).toEqual([COMB_ID])
    expect(listed.skipped?.[0]?.reason).toContain('waiting for your consent')
  })

  it('keeps the destination’s kind behind secret scrubbing', async () => {
    const notion = inMemoryProvider({ key: NOTION })
    const { provider } = coordinator([notion.coordinated], {
      enabled: { [NOTION]: true },
      destination: NOTION,
    })
    const scrubbing = withSecretScrubbing(provider)
    expect(scrubbing.kind).toBe('comb')

    await Effect.runPromise(scrubbing.list({ scope: PERSONAL_NOTES }))

    expect(scrubbing.kind).toBe('extension')
  })
})
