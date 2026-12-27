import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { NoteToolDetails } from '@shared/types/memory'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import type { NoteMutationApproval } from '../note-mutation-approval'
import { createSaveNoteTool } from '../save-note-tool'
import { recordingProvider, userPage } from './read-only-notes.test-support'

const NOW = Date.UTC(2026, 11, 15, 12)

async function harness(options: { readonly approval?: NoteMutationApproval } = {}) {
  const folder = path.join(await temporaryTestDirectory('save-note-'), 'personal')
  let clock = NOW
  const provider = createCombMemoryProvider({ personalFolder: folder, now: () => clock })
  const tool = createSaveNoteTool({
    scope: PERSONAL_NOTES,
    sourceSessionId: 'chat-1',
    provider,
    environment: { current: () => Effect.succeed('env-home') },
    alwaysLoadedLimit: DEFAULT_SETTINGS.memoryAlwaysLoadedLimit,
    approval: options.approval ?? { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
    now: () => clock,
  })
  const list = async (expiry: 'current' | 'all' = 'current') =>
    (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry }))).notes
  const saveText = async (args: object) => {
    const result = await tool.execute(args)
    if (result.details?.kind !== 'saved') throw new Error(`Not saved: ${result.text}`)
    return result.details
  }
  const folderText = async () => {
    const names = await readdir(folder)
    const texts = await Promise.all(names.map((name) => readFile(path.join(folder, name), 'utf8')))
    return texts.join('\n')
  }
  return {
    tool,
    list,
    saveText,
    folderText,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

function removedNotes(details: NoteToolDetails | null) {
  if (details?.kind !== 'removed') throw new Error('Expected removed notes')
  return details.notes
}

describe('save_note and the always-loaded limit', () => {
  it("counts a pinned page's text, so a note that no longer fits is refused", async () => {
    const details = 'x'.repeat(3 * DEFAULT_SETTINGS.memoryAlwaysLoadedLimit)
    const { provider, writes } = recordingProvider([userPage({ load: 'always', details })])
    const tool = createSaveNoteTool({
      scope: PERSONAL_NOTES,
      sourceSessionId: 'chat-1',
      provider,
      environment: { current: () => Effect.succeed('env-home') },
      alwaysLoadedLimit: DEFAULT_SETTINGS.memoryAlwaysLoadedLimit,
      approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
    })

    expect((await tool.execute({ text: 'Likes tea.' })).text).toContain('over their limit')
    expect((await tool.execute({ text: 'Likes tea.', load: 'on-demand' })).isError).toBeUndefined()
    expect(writes).toHaveLength(1)
  })
})

describe('save_note expiry', () => {
  it('keeps a note given a date through that day, then stops loading it', async () => {
    const { saveText, list, advance } = await harness()
    const details = await saveText({ text: 'Away in Lisbon.', until: '2026-12-20' })

    const endOfDay = new Date(2026, 11, 21).getTime()
    expect(details.expiresAt).toBe(endOfDay)
    expect((await list()).map((note) => note.text)).toEqual(['Away in Lisbon.'])
    advance(endOfDay - NOW)
    expect(await list()).toEqual([])
    expect((await list('all')).map((note) => note.expiresAt)).toEqual([endOfDay])
  })

  it('takes a date and time as the exact end', async () => {
    const { saveText } = await harness()
    const details = await saveText({ text: 'Booked a table.', until: '2026-12-15T20:30:00Z' })
    expect(details.expiresAt).toBe(Date.UTC(2026, 11, 15, 20, 30))
  })

  it.each([
    ['2026-12-14', 'already past'],
    ['next Friday', 'must be a date'],
    ['2026-02-30', 'must be a date'],
  ])('refuses until %s and saves nothing', async (until, reason) => {
    const { tool, list } = await harness()
    const result = await tool.execute({ text: 'Away.', until })
    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toContain(reason)
    expect(await list('all')).toEqual([])
  })
})

describe('save_note corrections and removals', () => {
  it('replaces notes with a new one, removing every trace of their text', async () => {
    const { saveText, list, folderText } = await harness()
    const old = await saveText({ text: 'Answers in French.', details: 'Except on Fridays.' })
    const other = await saveText({ text: 'Writes formally.', load: 'on-demand' })

    const details = await saveText({
      text: 'Answers in Spanish, formally.',
      replaces: [old.noteId, other.noteId],
    })

    expect((await list()).map((note) => note.text)).toEqual(['Answers in Spanish, formally.'])
    expect(details.replaced).toEqual([
      {
        id: old.noteId,
        environmentId: 'env-home',
        text: 'Answers in French.',
        details: 'Except on Fridays.',
        load: 'always',
        sourceSessionId: 'chat-1',
        createdAt: NOW,
        updatedAt: NOW,
        generatedBy: 'agent',
      },
      expect.objectContaining({ id: other.noteId, text: 'Writes formally.', load: 'on-demand' }),
    ])
    const text = await folderText()
    for (const forgotten of ['French', 'Fridays', 'Writes formally']) {
      expect(text).not.toContain(forgotten)
    }
    expect(text).toContain(`Note ${old.noteId} replaced by`)
  })

  it('removes the notes it names when given no text, and records them for Undo', async () => {
    const { tool, saveText, list } = await harness()
    const forgotten = await saveText({ text: 'Lives at 12 Rua Augusta.', until: '2027-01-01' })
    const kept = await saveText({ text: 'Prefers metric units.' })

    const result = await tool.execute({ replaces: [forgotten.noteId] })

    expect(result.isError).toBeUndefined()
    expect(result.text).toContain(`Removed from Personal notes:\n- ${forgotten.noteId}: Lives at`)
    expect(removedNotes(result.details)).toEqual([
      expect.objectContaining({
        id: forgotten.noteId,
        text: 'Lives at 12 Rua Augusta.',
        expiresAt: forgotten.expiresAt,
      }),
    ])
    expect((await list()).map((note) => note.id)).toEqual([kept.noteId])
  })

  it('refuses a note ID it does not hold, and changes nothing', async () => {
    const { tool, saveText, list } = await harness()
    const kept = await saveText({ text: 'Prefers metric units.' })
    const unknown = 'n_01kcm3x5r0a1b2c3d4e5f6g7h8'

    const correction = await tool.execute({ text: 'Prefers imperial.', replaces: [unknown] })
    const removal = await tool.execute({ replaces: [kept.noteId, unknown] })

    expect(correction).toMatchObject({ isError: true, details: null })
    expect(correction.text).toContain(`hold no note ${unknown}`)
    expect(removal.text).toMatch(/^The notes were not removed/)
    expect((await list()).map((note) => note.id)).toEqual([kept.noteId])
  })

  it.each([
    [{ replaces: ['../../etc/passwd'] }, 'is not a note ID'],
    [{}, 'The note text is empty.'],
    [{ text: '  ', replaces: [] }, 'The note text is empty.'],
  ])('refuses %j', async (args, reason) => {
    const { tool } = await harness()
    const result = await tool.execute(args)
    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toContain(reason)
  })
})

describe('save_note and read-only notes (ADR 0097)', () => {
  it.each([
    ['correct', { text: 'Prefers aisle seats.' }],
    ['remove', {}],
  ])(
    'refuses to %s a read-only note, says what to do instead, and writes nothing',
    async (_verb, args) => {
      const page = userPage()
      const { provider, writes } = recordingProvider([page])
      const tool = createSaveNoteTool({
        scope: PERSONAL_NOTES,
        sourceSessionId: 'chat-1',
        provider,
        environment: { current: () => Effect.succeed('env-home') },
        alwaysLoadedLimit: DEFAULT_SETTINGS.memoryAlwaysLoadedLimit,
        approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
        now: () => NOW,
      })

      const result = await tool.execute({ ...args, replaces: [page.id] })

      expect(result).toMatchObject({ isError: true, details: null })
      expect(result.text).toContain(`${page.id} ("Travel") is a read-only note`)
      expect(result.text).toMatch(/save your own note.*without "replaces".*tell the user/is)
      expect(writes).toEqual([])
    },
  )
})

describe('save_note with several Memory providers (ADR 0097)', () => {
  it('offers only the providers it can write to, and saves where the agent names', async () => {
    const saved: (string | undefined)[] = []
    const { provider } = recordingProvider([])
    const providers = [
      { key: 'comb', name: 'Comb', readOnly: false, scopes: ['personal'] as const },
      { key: 'ext:notion/pages', name: 'Notion', readOnly: false, scopes: ['personal'] as const },
      { key: 'ext:obsidian/vault', name: 'Vault', readOnly: true, scopes: ['personal'] as const },
    ]
    const tool = createSaveNoteTool({
      scope: PERSONAL_NOTES,
      sourceSessionId: 'chat-1',
      provider: {
        ...provider,
        save: (request) =>
          Effect.sync(() => {
            saved.push(request.providerKey)
            return { note: request.note, replaced: [] }
          }),
      },
      environment: { current: () => Effect.succeed('env-home') },
      alwaysLoadedLimit: DEFAULT_SETTINGS.memoryAlwaysLoadedLimit,
      approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
      now: () => NOW,
      providers,
    })

    expect(tool.parameters.properties.provider).toMatchObject({
      enum: ['comb', 'ext:notion/pages'],
    })
    await tool.execute({ text: 'Prefers tea.', provider: 'ext:notion/pages' })
    await tool.execute({ text: 'Prefers coffee.' })
    const refused = await tool.execute({ text: 'X.', provider: 'ext:obsidian/vault' })

    expect(saved).toEqual(['ext:notion/pages', undefined])
    expect(refused).toMatchObject({ isError: true })
  })

  it('offers no provider parameter with one place to save', () => {
    const { provider } = recordingProvider([])
    const tool = createSaveNoteTool({
      scope: PERSONAL_NOTES,
      sourceSessionId: 'chat-1',
      provider,
      environment: { current: () => Effect.succeed('env-home') },
      alwaysLoadedLimit: DEFAULT_SETTINGS.memoryAlwaysLoadedLimit,
      approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
      providers: [
        { key: 'comb', name: 'Comb', readOnly: false, scopes: ['personal'] },
        { key: 'ext:obsidian/vault', name: 'Vault', readOnly: true, scopes: ['personal'] },
      ],
    })

    expect(tool.parameters.properties.provider).toBeUndefined()
  })
})
