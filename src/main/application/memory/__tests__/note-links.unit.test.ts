import { fromPartial } from '@total-typescript/shoehorn'
import type { MemoryNoteLinkRequest } from '@shared/types/memory-notes-page'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { testNote } from '../../../adapters/memory/__tests__/comb-test-support'
import type { Note } from '../../../domain/memory/note'
import { NoteId } from '../../../domain/memory/note'
import { MemoryProvider, type ListNotesRequest } from '../../../ports/memory-provider'
import {
  type CoordinatedMemoryProvider,
  MemoryProviderDirectory,
} from '../../../ports/memory-providers'
import { SettingsService } from '../../../services/settings-service'
import {
  NO_NOTE_LINK_MESSAGE,
  NOTE_LINK_REFUSED_MESSAGE,
  resolveMemoryNoteLink,
} from '../note-links'

const PROVIDER_KEY = 'ext:memory-notebook/handbook'
const EXTENSION_ID = 'memory-notebook'
const OBSIDIAN_URL = 'obsidian://open?vault=Handbook&file=Team'

function extensionNote(rawId: string, openUrl?: string) {
  return testNote({
    id: NoteId(`${PROVIDER_KEY}:${rawId}`),
    providerKey: PROVIDER_KEY,
    ...(openUrl === undefined ? {} : { openUrl }),
  })
}

/**
 * The Host's Memory with one extension provider holding `notes`, whose manifest declares
 * `schemes`, and Settings kept in memory so a saved Allow is read back.
 */
function harness(options: {
  readonly notes: readonly Note[]
  readonly schemes?: readonly string[]
  readonly allowed?: Settings['extensionOpenUrlSchemesAllowed']
  readonly failSave?: true
}) {
  let settings: Settings = {
    ...DEFAULT_SETTINGS,
    extensionOpenUrlSchemesAllowed: options.allowed ?? {},
  }
  const listed: ListNotesRequest[] = []
  const provider: CoordinatedMemoryProvider = fromPartial({
    key: PROVIDER_KEY,
    name: 'Handbook',
    extensionId: EXTENSION_ID,
    extensionName: 'Memory Notebook',
    ...(options.schemes === undefined ? {} : { openUrlSchemes: options.schemes }),
  })
  const layer = Layer.mergeAll(
    Layer.succeed(
      MemoryProvider,
      fromPartial({
        list: (request: ListNotesRequest) => {
          listed.push(request)
          return Effect.succeed({ notes: options.notes })
        },
      }),
    ),
    Layer.succeed(
      MemoryProviderDirectory,
      fromPartial({ registered: () => Effect.succeed([provider]) }),
    ),
    Layer.succeed(
      SettingsService,
      fromPartial({
        get: () => Effect.succeed(settings),
        update: (partial: Partial<Settings>) =>
          options.failSave
            ? Effect.fail(new Error('disk full'))
            : Effect.sync(() => {
                settings = { ...settings, ...partial }
              }),
      }),
    ),
  )
  return {
    listed,
    allowed: () => settings.extensionOpenUrlSchemesAllowed,
    resolve: (request: Omit<MemoryNoteLinkRequest, 'scope'>) =>
      Effect.runPromise(
        Effect.provide(resolveMemoryNoteLink({ scope: { kind: 'personal' }, ...request }), layer),
      ),
  }
}

describe('the Host decides whether a note’s link opens (Q53)', () => {
  it('opens an https link without asking, reading the note from its own provider', async () => {
    const note = extensionNote('web', 'https://vault.example/a')
    const host = harness({ notes: [note] })

    await expect(host.resolve({ noteId: note.id })).resolves.toEqual({
      kind: 'open',
      url: 'https://vault.example/a',
    })
    expect(host.listed).toEqual([
      { scope: { kind: 'personal' }, expiry: 'all', providerKey: PROVIDER_KEY },
    ])
  })

  it('asks once before a declared scheme opens, and opens nothing until the person allows it', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({ notes: [note], schemes: ['obsidian'] })

    await expect(host.resolve({ noteId: note.id })).resolves.toEqual({
      kind: 'needs-approval',
      extensionName: 'Memory Notebook',
      scheme: 'obsidian',
    })
    expect(host.allowed()).toEqual({})
  })

  it('saves Allow by extension and scheme, then opens without asking again', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({ notes: [note], schemes: ['obsidian'], allowed: { other: ['zotero'] } })

    await expect(host.resolve({ noteId: note.id, allowScheme: true })).resolves.toEqual({
      kind: 'open',
      url: OBSIDIAN_URL,
      allowed: true,
    })
    expect(host.allowed()).toEqual({ other: ['zotero'], [EXTENSION_ID]: ['obsidian'] })
    await expect(host.resolve({ noteId: note.id })).resolves.toEqual({
      kind: 'open',
      url: OBSIDIAN_URL,
    })
  })

  it('opens nothing when the Allow cannot be saved', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({ notes: [note], schemes: ['obsidian'], failSave: true })

    await expect(host.resolve({ noteId: note.id, allowScheme: true })).resolves.toMatchObject({
      kind: 'refused',
    })
  })

  it('refuses a scheme the manifest no longer declares, even one the person allowed before', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({ notes: [note], schemes: [], allowed: { [EXTENSION_ID]: ['obsidian'] } })

    await expect(host.resolve({ noteId: note.id, allowScheme: true })).resolves.toEqual({
      kind: 'refused',
      message: NOTE_LINK_REFUSED_MESSAGE,
    })
    expect(host.allowed()).toEqual({ [EXTENSION_ID]: ['obsidian'] })
  })

  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,hi',
    'http://vault.example',
  ])('refuses %s even when declared, allowed and asked to allow', async (url) => {
    const scheme = url.slice(0, url.indexOf(':'))
    const note = extensionNote('bad', url)
    const host = harness({
      notes: [note],
      schemes: [scheme],
      allowed: { [EXTENSION_ID]: [scheme] },
    })

    await expect(host.resolve({ noteId: note.id, allowScheme: true })).resolves.toEqual({
      kind: 'refused',
      message: NOTE_LINK_REFUSED_MESSAGE,
    })
  })

  it('opens only the link the provider gives the note, and says when there is none', async () => {
    const withoutLink = extensionNote('plain')
    const host = harness({ notes: [withoutLink], schemes: ['obsidian'] })

    await expect(host.resolve({ noteId: withoutLink.id })).resolves.toEqual({
      kind: 'refused',
      message: NO_NOTE_LINK_MESSAGE,
    })
    await expect(host.resolve({ noteId: `${PROVIDER_KEY}:gone` })).resolves.toMatchObject({
      kind: 'refused',
    })
    await expect(host.resolve({ noteId: 'not a note id' })).resolves.toEqual({
      kind: 'refused',
      message: NO_NOTE_LINK_MESSAGE,
    })
  })
})
