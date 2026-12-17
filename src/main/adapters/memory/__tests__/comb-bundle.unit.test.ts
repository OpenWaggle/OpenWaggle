import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { createCombMemoryProvider } from '../comb-memory-provider'
import { folderFiles, NOW, testComb, testNote, TOMORROW, YESTERDAY } from './comb-test-support'
import { okfFindings } from './okf-conformance'

const VAULT_INDEX = '# My vault\n\n* [Recipes](recipes/) - what I cook\n'
const VAULT_LOG = '# Journal\n\n## 2026-12-01\n* Started this vault.\n'

describe("Comb's folder as an OKF 0.3 bundle", () => {
  it('lists every note in index.md, by how it loads, and conforms to OKF 0.3', async () => {
    const { folder, save } = await testComb()
    const always = testNote({ text: 'Answers in Spanish.' })
    const onDemand = testNote({ text: 'Flat lease ends in March.', load: 'on-demand' })
    const expired = testNote({ text: 'Away in Lisbon.', expiresAt: YESTERDAY })
    const later = testNote({ text: 'Travelling until tomorrow.', expiresAt: TOMORROW })
    for (const note of [always, onDemand, expired, later]) await save(note)

    const index = await readFile(path.join(folder, 'index.md'), 'utf8')
    expect(index).toBe(
      [
        '---',
        'okf_version: "0.3"',
        'title: Personal notes',
        "description: Notes OpenWaggle's agents keep about you, one per file.",
        'x-openwaggle-store: personal',
        '---',
        '',
        '# Always loaded',
        '',
        `* [${always.id}](${always.id}.md) - Answers in Spanish.`,
        `* [${later.id}](${later.id}.md) - Travelling until tomorrow.`,
        '',
        '# On demand',
        '',
        `* [${onDemand.id}](${onDemand.id}.md) - Flat lease ends in March.`,
        '',
        '# Expired',
        '',
        `* [${expired.id}](${expired.id}.md) - Away in Lisbon.`,
        '',
      ].join('\n'),
    )
    expect(await okfFindings(folder)).toEqual([])
  })

  it('keeps the frontmatter of index.md as the user left it when it regenerates the list', async () => {
    const { folder, save } = await testComb()
    await save(testNote({ text: 'Answers in Spanish.' }))
    const indexFile = path.join(folder, 'index.md')
    const edited = (await readFile(indexFile, 'utf8')).replace(
      'title: Personal notes',
      'title: My notes # renamed in Obsidian\nlicense: CC0-1.0',
    )
    await writeFile(indexFile, edited)

    await save(testNote({ text: 'Prefers metric units.' }))

    const index = await readFile(indexFile, 'utf8')
    expect(index).toContain('title: My notes # renamed in Obsidian\nlicense: CC0-1.0\n')
    expect(index).toContain('- Prefers metric units.')
    expect(await okfFindings(folder)).toEqual([])
  })

  it('logs each change under a dated heading, newest first, naming notes only by ID', async () => {
    const { folder, save, provider } = await testComb()
    const first = testNote({ text: 'Answers in Spanish.' })
    await save(first)
    const logFile = path.join(folder, 'log.md')
    await writeFile(
      logFile,
      (await readFile(logFile, 'utf8')).replace('## 2026-12-15', '## 2026-12-14'),
    )
    const corrected = testNote({ text: 'Answers in Spanish, formally.' })
    await save(corrected, { replaces: [first] })
    await save({ ...corrected, load: 'on-demand', updatedAt: NOW })
    await Effect.runPromise(provider.delete({ scope: PERSONAL_NOTES, ids: [corrected.id] }))

    expect(await readFile(logFile, 'utf8')).toBe(
      [
        '# Log',
        '',
        '## 2026-12-15',
        `* **Removal**: Note ${corrected.id} removed.`,
        `* **Update**: Note [${corrected.id}](${corrected.id}.md) changed.`,
        `* **Creation**: Note [${corrected.id}](${corrected.id}.md) added.`,
        `* **Update**: Note ${first.id} replaced by [${corrected.id}](${corrected.id}.md).`,
        '',
        '## 2026-12-14',
        `* **Creation**: Note [${first.id}](${first.id}.md) added.`,
        '',
      ].join('\n'),
    )
    expect(await okfFindings(folder)).toEqual([])
  })

  it('leaves none of the old text in the folder after a correction or a removal', async () => {
    const { folder, save, provider } = await testComb()
    const old = testNote({
      text: 'Lives at 12 Rua Augusta.',
      details: 'Third floor, the door code is 4512.',
    })
    const other = testNote({ text: 'Allergic to penicillin.', load: 'on-demand' })
    await save(old)
    await save(other)

    await save(testNote({ text: 'Lives in Porto.' }), { replaces: [old] })
    await Effect.runPromise(provider.delete({ scope: PERSONAL_NOTES, ids: [other.id] }))

    const files = await folderFiles(folder)
    for (const file of files) {
      for (const forgotten of ['Rua Augusta', 'door code', 'penicillin']) {
        expect(file.text, file.name).not.toContain(forgotten)
      }
    }
    expect(files.map((file) => file.name).sort()).toEqual([
      'index.md',
      'log.md',
      expect.stringMatching(/^n_\w+\.md$/),
    ])
  })

  it.each([
    ['an index.md and a log.md', { index: VAULT_INDEX, log: VAULT_LOG }],
    ['only a log.md', { log: VAULT_LOG }],
  ])(
    'leaves a vault with %s of its own byte for byte, through saves, corrections and removals',
    async (_label, files: { readonly index?: string; readonly log?: string }) => {
      const { folder, save, provider } = await testComb()
      await mkdir(folder, { recursive: true })
      if (files.index !== undefined) await writeFile(path.join(folder, 'index.md'), files.index)
      if (files.log !== undefined) await writeFile(path.join(folder, 'log.md'), files.log)

      const old = testNote({ text: 'Answers in French.' })
      const removed = testNote({ text: 'Allergic to penicillin.' })
      await save(old)
      await save(removed)
      const corrected = testNote({ text: 'Answers in Spanish.' })
      await save(corrected, { replaces: [old] })
      await save({ ...corrected, load: 'on-demand' })
      await Effect.runPromise(provider.delete({ scope: PERSONAL_NOTES, ids: [removed.id] }))

      const names = (await readdir(folder)).sort()
      expect(names).toEqual(
        [...(files.index === undefined ? [] : ['index.md']), 'log.md', `${corrected.id}.md`].sort(),
      )
      if (files.index !== undefined) {
        expect(await readFile(path.join(folder, 'index.md'), 'utf8')).toBe(files.index)
      }
      expect(await readFile(path.join(folder, 'log.md'), 'utf8')).toBe(files.log)
      const { notes } = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))
      expect(notes).toEqual([{ ...corrected, load: 'on-demand' }])
    },
  )

  it("refuses a folder whose index.md says it holds another store's notes", async () => {
    const { root, save } = await testComb()
    const project = { kind: 'project', projectPath: '/work/openwaggle' } as const
    await save(testNote(), { scope: project })
    const projectsFolder = path.join(root, 'projects')
    const [store] = await readdir(projectsFolder)
    const chosen = createCombMemoryProvider({
      personalFolder: path.join(root, 'personal'),
      chosenFolders: () =>
        Effect.succeed({ personal: path.join(projectsFolder, store ?? ''), projects: {} }),
    })

    const refused = await Effect.runPromise(Effect.flip(chosen.list({ scope: PERSONAL_NOTES })))

    expect(refused.reason).toBe('unavailable')
    expect(refused.message).toContain('not Personal notes')
  })
})
