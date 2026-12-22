import type { MemoryProvidersEnabled } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { type NoteScope, PERSONAL_NOTES } from '../../../domain/memory/note'
import { MemoryProviderError, type MemoryProviderShape } from '../../../ports/memory-provider'
import type { CoordinatedMemoryProvider } from '../../../ports/memory-providers'
import { createMemoryProviderCoordinator } from '../memory-provider-coordinator'
import type { NoteMutationApproval } from '../note-mutation-approval'
import { createSaveNoteTool } from '../save-note-tool'
import { withSecretScrubbing } from '../secret-scrubbing-memory-provider'
import { inMemoryProvider, testNote } from './memory-providers.test-support'

const COMB_ID = 'n_01kcm3x5r0a1b2c3d4e5f6g7h8'
const VAULT = 'ext:obsidian/vault'
const NOTION = 'ext:notion/pages'
const PROJECT: NoteScope = { kind: 'project', projectPath: '/repo' }

interface Options {
  readonly extensions: readonly CoordinatedMemoryProvider[]
  readonly destination: string
  readonly scope?: NoteScope
  readonly enabled?: MemoryProvidersEnabled
  /** What the user answers when asked; they decline by default. */
  readonly answer?: 'go-ahead' | 'declined'
}

function harness(options: Options) {
  const comb = inMemoryProvider({
    key: 'comb',
    name: 'Comb',
    notes: [testNote(COMB_ID, 'Answers in Spanish.')],
  })
  const combList = vi.fn(comb.coordinated.provider.list)
  const combWithSpy: CoordinatedMemoryProvider = {
    ...comb.coordinated,
    scopes: ['personal', 'project'],
    provider: { ...comb.coordinated.provider, list: combList },
  }
  const made = createMemoryProviderCoordinator({
    comb: combWithSpy,
    extensions: () => options.extensions,
    choices: () =>
      Effect.succeed({
        memoryProvidersEnabled:
          options.enabled ??
          Object.fromEntries(options.extensions.map((entry) => [entry.key, true])),
        memorySaveDestination: options.destination,
      }),
  })
  const provider: MemoryProviderShape = withSecretScrubbing(made.provider)
  // Outside content was read, so every save asks, and the test sees whether it did.
  const decide = vi.fn<NoteMutationApproval['decide']>(() =>
    Promise.resolve({ kind: options.answer ?? 'declined' }),
  )
  const tool = createSaveNoteTool({
    scope: options.scope ?? PERSONAL_NOTES,
    sourceSessionId: 'chat-1',
    provider,
    environment: { current: () => Effect.succeed('env-home') },
    alwaysLoadedLimit: 800,
    approval: { decide },
    providers: [
      { key: 'comb', name: 'Comb', readOnly: false, scopes: ['personal', 'project'] },
      ...options.extensions.map(({ key, name, readOnly, scopes }) => ({
        key,
        name,
        readOnly,
        scopes,
      })),
    ],
  })
  return { tool, decide, combList, comb, provider: made.provider }
}

describe('save_note resolves where the note goes before it asks the user (ADR 0097)', () => {
  it('says a read-only write destination is read-only, without asking', async () => {
    const vault = inMemoryProvider({ key: VAULT, name: 'Vault', readOnly: true })
    const { tool, decide } = harness({ extensions: [vault.coordinated], destination: VAULT })

    const result = await tool.execute({ text: 'Prefers aisle seats.' })

    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toContain('Vault is read-only')
    expect(decide).not.toHaveBeenCalled()
  })

  it('says a write destination that is not running is not running, without asking', async () => {
    const { tool, decide } = harness({ extensions: [], destination: VAULT })

    const result = await tool.execute({ text: 'Prefers aisle seats.' })

    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toContain('is not running')
    expect(decide).not.toHaveBeenCalled()
  })

  it('says a destination that does not keep the scope does not, without asking', async () => {
    const vault = inMemoryProvider({ key: VAULT, name: 'Vault' })
    const { tool, decide } = harness({
      extensions: [vault.coordinated],
      destination: VAULT,
      scope: PROJECT,
    })

    const result = await tool.execute({ text: 'Uses bun.' })

    expect(result.text).toContain('Vault does not keep Project notes.')
    expect(decide).not.toHaveBeenCalled()
  })

  it('checks the provider a save names as well as the destination', async () => {
    const vault = inMemoryProvider({ key: VAULT, name: 'Vault', readOnly: true })
    const pages = inMemoryProvider({ key: NOTION, name: 'Notion pages' })
    const { provider } = harness({
      extensions: [vault.coordinated, pages.coordinated],
      destination: 'comb',
    })

    const named = await Effect.runPromise(
      Effect.result(
        provider.checkSaveTarget?.({ scope: PERSONAL_NOTES, providerKey: VAULT }) ?? Effect.void,
      ),
    )
    const unknown = await Effect.runPromise(
      Effect.result(
        provider.checkSaveTarget?.({ scope: PERSONAL_NOTES, providerKey: 'ext:gone/none' }) ??
          Effect.void,
      ),
    )
    const fine = await Effect.runPromise(
      Effect.result(
        provider.checkSaveTarget?.({ scope: PERSONAL_NOTES, providerKey: NOTION }) ?? Effect.void,
      ),
    )

    expect(named._tag === 'Failure' && named.failure.message).toContain('Vault is read-only')
    expect(unknown._tag === 'Failure' && unknown.failure.message).toContain('is not running')
    expect(fine._tag).toBe('Success')
  })

  it('says a note it replaces cannot change before it asks', async () => {
    const vault = inMemoryProvider({
      key: VAULT,
      name: 'Vault',
      readOnly: true,
      notes: [testNote(`${VAULT}:Travel.md`, 'Window seat.')],
    })
    const { tool, decide } = harness({ extensions: [vault.coordinated], destination: 'comb' })

    const result = await tool.execute({
      text: 'Aisle seat.',
      replaces: [`${VAULT}:Travel.md`],
    })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('Vault is read-only')
    expect(decide).not.toHaveBeenCalled()
  })

  it('asks when the destination can take the note', async () => {
    const pages = inMemoryProvider({ key: NOTION, name: 'Notion pages' })
    const { tool, decide } = harness({ extensions: [pages.coordinated], destination: NOTION })

    await tool.execute({ text: 'Prefers aisle seats.' })

    expect(decide).toHaveBeenCalledTimes(1)
  })

  it('does not list Comb to save a new note into another provider', async () => {
    const pages = inMemoryProvider({ key: NOTION, name: 'Notion pages' })
    const { tool, combList } = harness({
      extensions: [pages.coordinated],
      destination: NOTION,
      answer: 'go-ahead',
    })

    const result = await tool.execute({ text: 'Prefers aisle seats.' })

    expect(result.details?.kind).toBe('saved')
    expect(pages.held.size).toBe(1)
    // Only a given ID is looked up in Comb (`expiry: 'all'`); the limit check lists its pinned notes.
    expect(combList.mock.calls.filter(([request]) => request.expiry === 'all')).toEqual([])
  })

  // Round-2 review P3: a failed cross-provider replace-delete after saving must return the receipt,
  // run onWritten, and report the unremoved IDs instead of answering "unavailable".
  it('returns the saved receipt and reports unremoved IDs when cross-provider replace-delete fails', async () => {
    const oldId = `${NOTION}:old-1`
    const pages = inMemoryProvider({
      key: NOTION,
      name: 'Notion pages',
      notes: [testNote(oldId, 'Old preference.')],
    })
    const failingDelete: CoordinatedMemoryProvider = {
      ...pages.coordinated,
      provider: {
        ...pages.coordinated.provider,
        delete: () =>
          Effect.fail(new MemoryProviderError('unavailable', 'Notion timed out deleting.')),
      },
    }
    const onWritten = vi.fn(() => Effect.void)
    const comb = inMemoryProvider({
      key: 'comb',
      name: 'Comb',
      notes: [testNote(COMB_ID, 'Answers in Spanish.')],
    })
    const made = createMemoryProviderCoordinator({
      comb: comb.coordinated,
      extensions: () => [failingDelete],
      choices: () =>
        Effect.succeed({
          memoryProvidersEnabled: { [NOTION]: true },
          memorySaveDestination: 'comb',
        }),
    })
    const tool = createSaveNoteTool({
      scope: PERSONAL_NOTES,
      sourceSessionId: 'chat-1',
      provider: withSecretScrubbing(made.provider),
      environment: { current: () => Effect.succeed('env-home') },
      alwaysLoadedLimit: 800,
      approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
      onWritten,
    })

    const result = await tool.execute({ text: 'New preference.', replaces: [oldId] })

    expect(result.isError).toBeUndefined()
    expect(result.details?.kind).toBe('saved')
    expect(result.text).not.toMatch(/unavailable/iu)
    expect(result.text).toContain(oldId)
    expect(onWritten).toHaveBeenCalledTimes(1)
    expect(onWritten).toHaveBeenCalledWith({
      saved: expect.objectContaining({ text: 'New preference.' }),
      removed: [],
    })
  })
})
