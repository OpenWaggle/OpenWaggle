import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { MemoryCombFolders } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import lockfile from 'proper-lockfile'
import { describe, expect, it } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { createCombMemoryProvider } from '../comb-memory-provider'
import { projectStoreName } from '../comb-folders'
import { NOW, testComb, testNote, TOMORROW, YESTERDAY } from './comb-test-support'

const PROJECT = { kind: 'project', projectPath: '/work/openwaggle' } as const

describe("Comb's stores and folders", () => {
  it('lists expired notes only when asked, and never finds them by search', async () => {
    const { provider, save } = await testComb()
    const current = testNote({ text: 'Trip to Lisbon this week.', expiresAt: TOMORROW })
    const expired = testNote({ text: 'Trip to Porto last week.', expiresAt: YESTERDAY })
    await save(current)
    await save(expired)

    const ids = async (expiry?: 'current' | 'expired' | 'all') =>
      (
        await Effect.runPromise(
          provider.list({ scope: PERSONAL_NOTES, load: 'always', ...(expiry ? { expiry } : {}) }),
        )
      ).notes.map((note) => note.id)
    expect(await ids()).toEqual([current.id])
    expect(await ids('expired')).toEqual([expired.id])
    expect(await ids('all')).toEqual([current.id, expired.id])
    const found = await Effect.runPromise(provider.search({ scope: PERSONAL_NOTES, query: 'trip' }))
    expect(found.results.map((result) => result.note.id)).toEqual([current.id])
  })

  it('keeps the expiry as an exact instant in x-openwaggle-expires', async () => {
    const { folder, provider, save } = await testComb()
    const note = testNote({ expiresAt: Date.UTC(2026, 11, 20, 23) })
    await save(note)

    const file = await readFile(path.join(folder, `${note.id}.md`), 'utf8')
    expect(file).toContain('x-openwaggle-expires: 2026-12-20T23:00:00.000Z\n')
    const { notes } = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))
    expect(notes).toEqual([note])
  })

  it('names a project store after the project and a hash of its path', () => {
    expect(projectStoreName('/work/Open Waggle/')).toMatch(/^open-waggle-[0-9a-f]{16}$/)
    expect(projectStoreName('/work/openwaggle')).not.toBe(projectStoreName('/home/openwaggle'))
  })

  it('finds the notes a Session saved in every store, the project stores included', async () => {
    const { provider, save } = await testComb()
    const personal = testNote({ sourceSessionId: 'chat-9' })
    const project = testNote({ sourceSessionId: 'chat-9' })
    await save(personal)
    await save(project, { scope: PROJECT })
    await save(testNote({ sourceSessionId: 'chat-1' }), { scope: PROJECT })

    const { notes } = await Effect.runPromise(
      provider.listBySourceSession({ sourceSessionId: 'chat-9' }),
    )
    expect(notes).toEqual([
      { scope: PERSONAL_NOTES, note: personal },
      { scope: PROJECT, note: project },
    ])
  })

  it('uses the folder chosen in Settings, and moves no notes when the choice changes', async () => {
    const { root, folder, save } = await testComb()
    const chosen = path.join(root, 'Synced', 'Notes')
    await mkdir(chosen, { recursive: true })
    const before = testNote({ text: 'Saved before the change.' })
    await save(before)
    let folders: MemoryCombFolders = { personal: chosen, projects: {} }
    const provider = createCombMemoryProvider({
      personalFolder: folder,
      chosenFolders: () => Effect.succeed(folders),
      now: () => NOW,
    })
    const texts = async () =>
      (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).notes.map(
        (note) => note.text,
      )

    expect(await texts()).toEqual([])
    const after = testNote({ text: 'Saved after the change.' })
    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: after }))
    expect(await readdir(chosen)).toContain(`${after.id}.md`)
    expect(await readdir(folder)).not.toContain(`${after.id}.md`)
    folders = { personal: null, projects: {} }
    expect(await texts()).toEqual(['Saved before the change.'])
  })

  it('is unavailable, and creates nothing, when a chosen folder is missing', async () => {
    const { root, folder } = await testComb()
    const missing = path.join(root, 'Unplugged drive', 'Notes')
    const provider = createCombMemoryProvider({
      personalFolder: folder,
      chosenFolders: () => Effect.succeed({ personal: missing, projects: {} }),
    })

    const listed = await Effect.runPromise(Effect.flip(provider.list({ scope: PERSONAL_NOTES })))
    const saved = await Effect.runPromise(
      Effect.flip(provider.save({ scope: PERSONAL_NOTES, note: testNote() })),
    )

    expect([listed.reason, saved.reason]).toEqual(['unavailable', 'unavailable'])
    expect(listed.message).toContain('does not exist')
    expect(await readdir(root)).not.toContain('Unplugged drive')
  })

  // Runs everywhere but as root, which may write to any folder.
  it.skipIf(process.getuid?.() === 0)(
    'is unavailable when it cannot write to the folder',
    async () => {
      const { folder, save, provider } = await testComb()
      await save(testNote())
      await chmod(folder, 0o500)
      try {
        const refused = await Effect.runPromise(
          Effect.flip(provider.save({ scope: PERSONAL_NOTES, note: testNote() })),
        )
        expect(refused.reason).toBe('unavailable')
      } finally {
        await chmod(folder, 0o700)
      }
    },
  )

  it('is unavailable when a file stands where the folder should be', async () => {
    const { root, folder, provider } = await testComb()
    await writeFile(folder, 'not a folder')
    const refused = await Effect.runPromise(Effect.flip(provider.list({ scope: PERSONAL_NOTES })))
    expect(refused.reason).toBe('unavailable')
    await rm(folder)
    expect(await readdir(root)).toEqual([])
  })

  it('waits for the write lock another Session Host holds before it writes', async () => {
    const { folder, save, provider } = await testComb()
    await save(testNote({ text: 'First.' }))
    const release = await lockfile.lock(path.join(folder, '.comb-write'), { realpath: false })
    let finished = false
    const second = testNote({ text: 'Second.' })
    const saving = Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: second })).then(
      () => {
        finished = true
      },
    )

    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(finished).toBe(false)
    await release()
    await saving

    expect(await readFile(path.join(folder, 'index.md'), 'utf8')).toContain('- Second.')
  })

  it('keeps every note in index.md and log.md when two Hosts save at once', async () => {
    const { folder, save } = await testComb()
    await save(testNote({ text: 'Seed.' }))
    const other = createCombMemoryProvider({ personalFolder: folder, now: () => NOW })
    const notes = Array.from({ length: 12 }, (_unused, index) =>
      testNote({ text: `Note ${index}.` }),
    )

    await Promise.all(
      notes.map((note, index) =>
        index % 2 === 0
          ? save(note)
          : Effect.runPromise(other.save({ scope: PERSONAL_NOTES, note })),
      ),
    )

    const index = await readFile(path.join(folder, 'index.md'), 'utf8')
    const log = await readFile(path.join(folder, 'log.md'), 'utf8')
    for (const note of notes) {
      expect(index).toContain(`[${note.id}]`)
      expect(log).toContain(`[${note.id}]`)
    }
    expect((await readdir(folder)).filter((name) => name.startsWith('.'))).toEqual([])
  })
})
