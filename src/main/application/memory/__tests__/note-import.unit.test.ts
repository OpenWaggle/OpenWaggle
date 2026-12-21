import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { MemoryNotesImportRequest } from '@shared/types/memory-note-import'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { NOW, testComb, testNote } from '../../../adapters/memory/__tests__/comb-test-support'
import {
  HERMES_MEMORY,
  HERMES_USER,
  OPENCLAW_USER,
} from '../../../domain/memory/__tests__/note-import.test-support'
import { type Note, PERSONAL_NOTES } from '../../../domain/memory/note'
import { qualifiedNoteId } from '../../../domain/memory/note-provider-ids'
import { EnvironmentIdentity } from '../../../ports/environment-identity'
import {
  MemoryProvider,
  MemoryProviderError,
  type MemoryProviderShape,
  type SaveNoteRequest,
} from '../../../ports/memory-provider'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { withSecretScrubbing } from '../secret-scrubbing-memory-provider'
import { importMemoryNotes, listMemoryImportSources, previewMemoryImport } from '../note-import'
import type { MemoryImportLocations } from '../note-import-sources'

async function hermesHome() {
  const home = await temporaryTestDirectory('import-service-')
  const hermesRoot = path.join(home, '.hermes')
  await mkdir(path.join(hermesRoot, 'memories'), { recursive: true })
  await writeFile(path.join(hermesRoot, 'memories', 'MEMORY.md'), HERMES_MEMORY)
  await writeFile(path.join(hermesRoot, 'memories', 'USER.md'), HERMES_USER)
  const locations: MemoryImportLocations = { home, hermesRoot }
  return { locations, user: path.join(hermesRoot, 'memories', 'USER.md') }
}

function runWith<A, E>(
  provider: MemoryProviderShape,
  effect: Effect.Effect<A, E, MemoryProvider | EnvironmentIdentity>,
) {
  return Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(MemoryProvider, withSecretScrubbing(provider)),
          Layer.succeed(EnvironmentIdentity, { current: () => Effect.succeed('env-home') }),
        ),
      ),
    ),
  )
}

function list(provider: MemoryProviderShape) {
  return Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' })).then(
    ({ notes }) => notes,
  )
}

describe('previewMemoryImport', () => {
  it('lists a found file as drafts: secrets scrubbed, a note already there marked, the file untouched', async () => {
    const { locations, user } = await hermesHome()
    const comb = await testComb()
    await comb.save(testNote({ text: 'prefers answers in British English.' }))

    const sources = await runWith(comb.provider, listMemoryImportSources(locations))
    expect(sources.sources.map((source) => `${source.file} ${String(source.entries)}`)).toEqual([
      'MEMORY.md 3',
      'USER.md 3',
    ])
    const preview = await runWith(
      comb.provider,
      previewMemoryImport({ kind: 'found', path: user }, locations),
    )

    expect(preview).toEqual({
      kind: 'drafts',
      origin: 'Hermes USER.md',
      drafts: [
        { text: 'Name: Sam, a backend engineer in Lisbon' },
        { text: 'Prefers answers in British English', alreadyThere: true },
        {
          text: 'Staging deploy token is [REDACTED_GITHUB_TOKEN], rotated monthly',
          removedSecrets: ['github-token'],
        },
      ],
    })
    expect(await readFile(user, 'utf8')).toBe(HERMES_USER)
  })

  it('splits a chosen Markdown file, and refuses an entry that was only a secret', async () => {
    const { locations } = await hermesHome()
    const comb = await testComb()
    const text = `${OPENCLAW_USER}\n- sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCD\n`

    const preview = await runWith(
      comb.provider,
      previewMemoryImport({ kind: 'chosen', name: 'codex.md', text }, locations),
    )

    if (preview.kind !== 'drafts') throw new Error('Expected drafts')
    expect(preview.origin).toBe('codex.md')
    expect(preview.drafts.map((draft) => draft.text)).toHaveLength(5)
    expect(preview.drafts[1]?.details).toBe('Section: Directives')
    expect(preview.drafts[4]).toMatchObject({
      removedSecrets: ['api-key'],
      refused: expect.stringContaining('only an API key'),
    })
  })

  it('reads only a file it found itself', async () => {
    const { locations } = await hermesHome()
    const comb = await testComb()
    const elsewhere = path.join(locations.home, 'secrets.md')
    await writeFile(elsewhere, '- private\n')

    expect(
      await runWith(
        comb.provider,
        previewMemoryImport({ kind: 'found', path: elsewhere }, locations),
      ),
    ).toEqual({ kind: 'unavailable', reason: 'This file is no longer there. Choose another.' })
  })
})

describe('importMemoryNotes', () => {
  const request: MemoryNotesImportRequest = {
    origin: 'Hermes USER.md',
    notes: [
      { text: 'Prefers answers in British English' },
      { text: 'Uses fish as the login shell' },
      { text: 'Uses fish as the login shell.' },
      { text: 'Disk is full here' },
      { text: 'Deploys on Fridays', details: 'Key ghp_abcdefghijklmnopqrstuvwxyz0123456789' },
    ],
  }

  it('saves each new note on demand into Personal notes, skips duplicates, and goes on past a failure', async () => {
    const comb = await testComb()
    await comb.save(testNote({ text: 'Prefers answers in British English.' }))
    const failing: MemoryProviderShape = {
      ...comb.provider,
      save: (saved) =>
        saved.note.text === 'Disk is full here'
          ? Effect.fail(new MemoryProviderError('unavailable', 'The disk is full.'))
          : comb.provider.save(saved),
    }

    const report = await runWith(failing, importMemoryNotes(request, NOW))

    expect(report).toEqual({
      imported: 2,
      skipped: ['Prefers answers in British English', 'Uses fish as the login shell.'],
      failed: [{ text: 'Disk is full here', reason: 'The disk is full.' }],
    })
    const imported = (await list(comb.provider)).filter((note) => note.createdAt >= NOW)
    expect(imported).toEqual([
      expect.objectContaining({
        text: 'Uses fish as the login shell',
        load: 'on-demand',
        generatedBy: 'user',
        environmentId: 'env-home',
        importedFrom: 'Hermes USER.md',
      }),
      expect.objectContaining({
        text: 'Deploys on Fridays',
        details: 'Key [REDACTED_GITHUB_TOKEN]',
      }),
    ])
    expect(imported.every((note) => note.sourceSessionId === undefined)).toBe(true)
  })

  it('refuses a note over the text limit without saving it', async () => {
    const comb = await testComb()
    const report = await runWith(
      comb.provider,
      importMemoryNotes({ origin: 'notes.md', notes: [{ text: 'x'.repeat(301) }] }, NOW),
    )
    expect(report.imported).toBe(0)
    expect(report.failed[0]?.reason).toContain('301 characters')
  })

  it('checks every provider for duplicates and leaves the save to the write destination', async () => {
    const vaultKey = 'ext:obsidian/vault'
    const vaultNote: Note = {
      ...testNote({ text: 'Uses fish as the login shell', load: 'on-demand' }),
      id: qualifiedNoteId(vaultKey, 'Shell.md'),
      providerKey: vaultKey,
    }
    const saves: SaveNoteRequest[] = []
    const coordinator: MemoryProviderShape = {
      kind: 'comb',
      save: (request) =>
        Effect.sync(() => {
          saves.push(request)
          return { note: request.note, replaced: [] }
        }),
      list: (request) =>
        Effect.succeed({
          notes:
            request.providerKey === undefined || request.providerKey === vaultKey
              ? [vaultNote]
              : [],
        }),
      search: () => Effect.succeed({ results: [] }),
      delete: () => Effect.succeed({ deleted: [] }),
      listBySourceSession: () => Effect.succeed({ notes: [] }),
    }

    const report = await runWith(
      coordinator,
      importMemoryNotes(
        {
          origin: 'OpenClaw MEMORY.md',
          notes: [{ text: 'Uses fish as the login shell.' }, { text: 'Prefers tabs' }],
        },
        NOW,
      ),
    )

    expect(report).toEqual({ imported: 1, skipped: ['Uses fish as the login shell.'], failed: [] })
    expect(saves).toEqual([
      {
        scope: PERSONAL_NOTES,
        note: expect.objectContaining({ text: 'Prefers tabs', importedFrom: 'OpenClaw MEMORY.md' }),
        newNote: true,
      },
    ])
    expect(saves[0]).not.toHaveProperty('providerKey')
  })

  it('fails every note when Personal notes cannot be read', async () => {
    const comb = await testComb()
    const unreadable: MemoryProviderShape = {
      ...comb.provider,
      list: () => Effect.fail(new MemoryProviderError('unavailable', 'The folder is gone.')),
    }
    const report = await runWith(
      unreadable,
      importMemoryNotes({ origin: 'notes.md', notes: [{ text: 'One' }, { text: 'Two' }] }, NOW),
    )
    expect(report).toEqual({
      imported: 0,
      skipped: [],
      failed: [
        { text: 'One', reason: 'The folder is gone.' },
        { text: 'Two', reason: 'The folder is gone.' },
      ],
    })
  })
})
