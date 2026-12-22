import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import {
  formatNoteId,
  type Note,
  type NoteScope,
  PERSONAL_NOTES,
} from '../../../domain/memory/note'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createCombMemoryProvider } from '../comb-memory-provider'

let sequence = 0
function note(overrides: Partial<Note> = {}) {
  sequence += 1
  const saved: Note = {
    id: formatNoteId(Date.UTC(2026, 11, 15) + sequence, new Uint8Array(10).fill(sequence)),
    environmentId: 'env-home',
    text: 'Answers in Spanish.',
    load: 'always',
    sourceSessionId: 'chat-1',
    createdAt: Date.UTC(2026, 11, 15, 9),
    updatedAt: Date.UTC(2026, 11, 15, 9),
    generatedBy: 'agent',
    ...overrides,
  }
  return saved
}

async function comb() {
  const folder = path.join(await temporaryTestDirectory('comb-'), 'personal')
  return { folder, provider: createCombMemoryProvider({ personalFolder: folder }) }
}

function frontmatterOf(file: string) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(file)
  if (!match?.[1]) throw new Error('The note file has no frontmatter')
  const parsed: unknown = parse(match[1])
  return parsed
}

describe('Comb', () => {
  it('writes a note as an OKF 0.3 concept named by its ID, and lists it back', async () => {
    const { folder, provider } = await comb()
    const saved = note({ details: 'Even when the user writes in English.' })

    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: saved }))

    expect((await readdir(folder)).sort()).toEqual(['index.md', 'log.md', `${saved.id}.md`])
    const file = await readFile(path.join(folder, `${saved.id}.md`), 'utf8')
    expect(frontmatterOf(file)).toEqual({
      type: 'Note',
      description: 'Answers in Spanish.',
      generated: { by: 'openwaggle/agent', at: '2026-12-15T09:00:00.000Z' },
      'x-openwaggle-id': saved.id,
      'x-openwaggle-load': 'always',
      'x-openwaggle-source-session': 'chat-1',
      'x-openwaggle-environment': 'env-home',
      'x-openwaggle-created': '2026-12-15T09:00:00.000Z',
    })
    expect(file.endsWith('---\nEven when the user writes in English.\n')).toBe(true)
    await expect(Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).resolves.toEqual({
      notes: [saved],
    })
  })

  it("writes the user's confirmation as OKF verified, and reads it back", async () => {
    const { folder, provider } = await comb()
    const saved = note({ confirmedByUserAt: Date.UTC(2026, 11, 15, 10) })

    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: saved }))

    const file = await readFile(path.join(folder, `${saved.id}.md`), 'utf8')
    expect(frontmatterOf(file)).toMatchObject({
      verified: { by: 'human:user', at: '2026-12-15T10:00:00.000Z' },
    })
    await expect(Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).resolves.toEqual({
      notes: [saved],
    })
  })

  it('records where an imported note came from, keeps it through an edit, and reads it back', async () => {
    const { folder, provider } = await comb()
    const { sourceSessionId: _none, ...rest } = note({ load: 'on-demand', generatedBy: 'user' })
    const imported: Note = { ...rest, importedFrom: 'Hermes USER.md' }
    const file = path.join(folder, `${imported.id}.md`)

    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: imported }))
    expect(frontmatterOf(await readFile(file, 'utf8'))).toMatchObject({
      'x-openwaggle-imported-from': 'Hermes USER.md',
    })
    const edited: Note = {
      ...imported,
      text: 'Answers in Portuguese.',
      updatedAt: imported.updatedAt + 1,
    }
    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: edited }))

    expect(frontmatterOf(await readFile(file, 'utf8'))).toMatchObject({
      description: 'Answers in Portuguese.',
      'x-openwaggle-imported-from': 'Hermes USER.md',
    })
    await expect(Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).resolves.toEqual({
      notes: [edited],
    })
    const { importedFrom: _gone, ...unmarked } = edited
    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: unmarked }))
    expect(frontmatterOf(await readFile(file, 'utf8'))).not.toHaveProperty(
      'x-openwaggle-imported-from',
    )
  })

  it('replaces a note saved again with its ID, and removes the ones it replaces', async () => {
    const { provider } = await comb()
    const kept = note()
    const old = note({ text: 'Answers in French.' })
    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: kept }))
    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: old }))

    const corrected = {
      ...kept,
      text: 'Answers in Spanish, formally.',
      updatedAt: kept.updatedAt + 1,
    }
    const receipt = await Effect.runPromise(
      provider.save({ scope: PERSONAL_NOTES, note: corrected, replaces: [old.id] }),
    )

    expect(receipt.replaced).toEqual([old.id])
    const { notes } = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))
    expect(notes).toEqual([corrected])
  })

  it('lists one load kind, oldest first, and searches the text and details', async () => {
    const { provider } = await comb()
    const always = note({ text: 'Prefers metric units.' })
    const onDemand = note({ text: 'Flat lease ends in March.', load: 'on-demand' })
    for (const saved of [onDemand, always]) {
      await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: saved }))
    }

    const alwaysLoaded = await Effect.runPromise(
      provider.list({ scope: PERSONAL_NOTES, load: 'always' }),
    )
    expect(alwaysLoaded.notes.map((saved) => saved.id)).toEqual([always.id])
    const all = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))
    expect(all.notes.map((saved) => saved.id)).toEqual([always.id, onDemand.id])
    const found = await Effect.runPromise(
      provider.search({ scope: PERSONAL_NOTES, query: 'LEASE march' }),
    )
    expect(found.results.map((result) => result.note.id)).toEqual([onDemand.id])
  })

  it('deletes notes and lists the ones a Session saved', async () => {
    const { folder, provider } = await comb()
    const fromChat = note({ sourceSessionId: 'chat-2' })
    const other = note({ sourceSessionId: 'chat-3' })
    for (const saved of [fromChat, other]) {
      await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: saved }))
    }

    await expect(
      Effect.runPromise(provider.listBySourceSession({ sourceSessionId: 'chat-2' })),
    ).resolves.toEqual({ notes: [{ scope: PERSONAL_NOTES, note: fromChat }] })
    await expect(
      Effect.runPromise(provider.delete({ scope: PERSONAL_NOTES, ids: [fromChat.id, note().id] })),
    ).resolves.toEqual({ deleted: [fromChat.id] })
    expect((await readdir(folder)).filter((name) => name.startsWith('n_'))).toEqual([
      `${other.id}.md`,
    ])
  })

  it('reads nothing from an empty or missing folder', async () => {
    const { provider } = await comb()
    await expect(Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).resolves.toEqual({
      notes: [],
    })
  })

  it("skips index.md, log.md, hidden files and Markdown that is not one of Comb's notes", async () => {
    const { folder, provider } = await comb()
    const saved = note()
    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: saved }))
    await writeFile(path.join(folder, 'index.md'), '---\ntype: Note\n---\n')
    await writeFile(path.join(folder, 'log.md'), '# Log\n')
    await writeFile(path.join(folder, `.${saved.id}.md.tmp`), 'partial')
    await writeFile(path.join(folder, 'README.md'), 'No frontmatter.\n')
    await writeFile(path.join(folder, 'broken.md'), '---\ntype: [unclosed\n---\n')

    const { notes } = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))
    expect(notes).toEqual([saved])
  })

  it('keeps Project notes in a store of their own, apart from Personal notes', async () => {
    const { folder, provider } = await comb()
    const project = { kind: 'project', projectPath: '/work/openwaggle' } as const
    const personal = note({ text: 'Answers in Spanish.' })
    const projectNote = note({ text: 'Tests run with bun.' })
    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: personal }))
    await Effect.runPromise(provider.save({ scope: project, note: projectNote }))

    const listed = async (scope: NoteScope) =>
      (await Effect.runPromise(provider.list({ scope }))).notes.map((saved) => saved.text)
    expect(await listed(PERSONAL_NOTES)).toEqual(['Answers in Spanish.'])
    expect(await listed(project)).toEqual(['Tests run with bun.'])
    expect(await listed({ kind: 'project', projectPath: '/work/other' })).toEqual([])
    const [store] = await readdir(path.join(path.dirname(folder), 'projects'))
    expect(store).toMatch(/^openwaggle-[0-9a-f]{16}$/)
  })
})
