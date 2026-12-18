import { mkdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { type NoteScope, PERSONAL_NOTES } from '../../../domain/memory/note'
import { MemoryProviderError } from '../../../ports/memory-provider'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { agentNote, NOW, testVault } from './vault-test-support'

describe('the Vault provider reads the vault (#622 decision 24)', () => {
  it("reads every Markdown page as the user's read-only page, named by its file", async () => {
    const vault = await testVault()
    await vault.write('Travel.md', '---\ntags: [trips]\n---\nWindow seat, always.\n')
    await vault.write('Journal/2026/Plans.md', 'No header here.')
    await vault.write('Journal/picture.png', 'not a page')

    const notes = await vault.list()

    expect(notes.map((note) => [note.text, note.details, note.load, note.readOnly])).toEqual(
      expect.arrayContaining([
        ['Travel', 'Window seat, always.', 'on-demand', true],
        ['Plans', 'No header here.', 'on-demand', true],
      ]),
    )
    expect(notes).toHaveLength(2)
    expect(notes[0]).toMatchObject({ generatedBy: 'user', id: expect.stringMatching(/^p_/) })
  })

  it('never reads .obsidian, .trash, hidden or left-out folders, or pages marked never', async () => {
    const vault = await testVault({ settings: { excludedFolders: ['Private'] } })
    await vault.write('Kept.md', 'kept')
    await vault.write('.obsidian/workspace.md', 'settings')
    await vault.write('.trash/Old.md', 'deleted')
    await vault.write('.git/notes.md', 'hidden')
    await vault.write('Private/Diary/Day.md', 'secret')
    await vault.write('Health.md', '---\nopenwaggle: never\n---\nprivate')
    await vault.write('Broken.md', '---\nopenwaggle: never\n: : bad yaml [\n---\nprivate')

    expect((await vault.list()).map((note) => note.text)).toEqual(['Kept'])
    expect(await vault.search('secret private settings deleted hidden')).toEqual([])
  })

  it('loads pages marked openwaggle: always at the start, in full', async () => {
    const vault = await testVault()
    await vault.write('About me.md', '---\nopenwaggle: always\n---\nI live in Lisbon.\n\nI cycle.')
    await vault.write('Recipes.md', 'Soup.')

    const always = await vault.list({ load: 'always' })

    expect(always).toEqual([
      expect.objectContaining({
        text: 'About me',
        details: 'I live in Lisbon.\n\nI cycle.',
        load: 'always',
        readOnly: true,
      }),
    ])
  })

  it('names the folder of a page below the top of the vault, so pages with one name differ', async () => {
    const vault = await testVault()
    await vault.write('Journal/2026/Monday.md', 'Long walk.')
    await vault.write('Monday.md', 'Gym.')

    const pages = await vault.list()

    expect(pages.map((page) => [page.text, page.pageFolder])).toEqual(
      expect.arrayContaining([
        ['Monday', 'Journal/2026'],
        ['Monday', undefined],
      ]),
    )
  })

  it('keeps a page ID while the page stays where it is', async () => {
    const vault = await testVault()
    await vault.write('Travel.md', 'one')
    const [before] = await vault.list()
    await vault.write('Travel.md', 'two, longer')
    const [after] = await vault.list()

    expect(after?.id).toBe(before?.id)
    expect(after?.details).toBe('two, longer')
  })
})

describe('an unavailable vault', () => {
  it.each([
    ['no vault is chosen', null, /No vault folder is chosen/],
    ['the folder is missing', 'missing', /does not exist/],
    ['the path is a file', 'file', /is not a folder/],
  ])('fails as unavailable when %s, and creates nothing', async (_case, kind, message) => {
    const root = await temporaryTestDirectory('vault-missing-')
    const file = path.join(root, 'file')
    await writeFile(file, 'x')
    const folder = kind === null ? null : kind === 'missing' ? path.join(root, 'Vault') : file
    const vault = await testVault({ settings: { folder } })

    const error = await Effect.runPromise(
      Effect.flip(vault.provider.list({ scope: PERSONAL_NOTES })),
    )

    expect(error).toBeInstanceOf(MemoryProviderError)
    expect(error).toMatchObject({ reason: 'unavailable', message: expect.stringMatching(message) })
    if (kind === 'missing') {
      await expect(
        Effect.runPromise(Effect.flip(vault.provider.list({ scope: PERSONAL_NOTES }))),
      ).resolves.toBeInstanceOf(MemoryProviderError)
    }
  })
})

describe('path safety', () => {
  it('follows no link out of the vault, so a page outside it is never read', async () => {
    const vault = await testVault()
    const outside = await temporaryTestDirectory('vault-outside-')
    await mkdir(path.join(outside, 'Folder'))
    await writeFile(path.join(outside, 'Secret.md'), 'outside secret')
    await writeFile(path.join(outside, 'Folder', 'Other.md'), 'outside other')
    await symlink(path.join(outside, 'Secret.md'), path.join(vault.vault, 'Secret.md'))
    await symlink(path.join(outside, 'Folder'), path.join(vault.vault, 'Folder'))
    await vault.write('Inside.md', 'inside')

    expect((await vault.list()).map((note) => note.text)).toEqual(['Inside'])
  })
})

describe('Project notes in the vault (stage 7, modelled now)', () => {
  const project: NoteScope = { kind: 'project', projectPath: '/work/openwaggle' }

  it("keeps a project's notes in OpenWaggle/Projects/<project name>/, apart from Personal notes", async () => {
    const vault = await testVault()
    const note = agentNote({ text: 'Uses bun only.' })

    await vault.save(note, { scope: project })
    await vault.write('Travel.md', 'Window seat.')

    expect(await vault.files()).toEqual([
      'OpenWaggle/Projects/openwaggle/Uses bun only.md',
      'Travel.md',
    ])
    expect(await vault.list({ scope: project })).toEqual([note])
    expect((await vault.list()).map((held) => held.text)).toEqual(['Travel'])
  })

  it("searches the user's vault in a Chat and only the project's folder for its set", async () => {
    const vault = await testVault({ settings: { projects: { '/work/other': 'Work/Other' } } })
    await vault.write('Bun notes.md', 'bun is fast')
    await vault.write('OpenWaggle/Projects/openwaggle/Bun only.md', 'bun only in openwaggle')
    await vault.write('OpenWaggle/Projects/legacy/Bun.md', 'bun in legacy')
    await vault.write('Work/Other/Bun.md', 'bun in other')

    const titles = async (scope: NoteScope) =>
      (await vault.search('bun', scope)).map((result) => result.note.text)

    expect(await titles(PERSONAL_NOTES)).toEqual(['Bun notes'])
    expect(await titles(project)).toEqual(['Bun only'])
    expect(await titles({ kind: 'project', projectPath: '/work/other' })).toEqual(['Bun'])
  })
})

describe('listing', () => {
  it('lists expired agent pages only when asked, and the notes a Session saved', async () => {
    const vault = await testVault()
    const current = agentNote({ text: 'Current.' })
    const expired = agentNote({
      text: 'Away in Lisbon.',
      // A whole minute: a vault page keeps its times to the minute.
      expiresAt: NOW - 60_000,
      sourceSessionId: 'chat-2',
    })
    await vault.save(current)
    await vault.save(expired)
    await vault.write('Travel.md', 'Window seat.')

    expect((await vault.list()).map((note) => note.text).sort()).toEqual(['Current.', 'Travel'])
    expect(await vault.list({ expiry: 'expired' })).toEqual([expired])
    const fromSession = await Effect.runPromise(
      vault.provider.listBySourceSession({ sourceSessionId: 'chat-2' }),
    )
    expect(fromSession.notes).toEqual([{ scope: PERSONAL_NOTES, note: expired }])
  })
})

describe('page headers (PR #650 review)', () => {
  it.each([
    ['a comment after it', 'openwaggle: never   # keep out\n'],
    ['spaces and quotes', '  openwaggle:   "never"  \n'],
  ])('leaves out a page whose broken header says never with %s', async (_case, line) => {
    const vault = await testVault()
    await vault.write('Health.md', `---\ntags: [unclosed\n${line}---\nprivate`)
    await vault.write('Kept.md', 'kept')

    expect((await vault.list()).map((note) => note.text)).toEqual(['Kept'])
  })

  it('reads a header after a byte order mark, and a pin rewrites the page without the mark', async () => {
    const vault = await testVault()
    await vault.write('About me.md', '\uFEFF---\nopenwaggle: always\n---\nI live in Lisbon.')
    await vault.write('Travel.md', '\uFEFF---\ntags: [trips]\n---\nWindow seat.')

    expect(await vault.list({ load: 'always' })).toEqual([
      expect.objectContaining({ text: 'About me', details: 'I live in Lisbon.' }),
    ])
    const travel = (await vault.list()).find((note) => note.text === 'Travel')
    if (!travel) throw new Error('Expected the page')
    await vault.save({ ...travel, load: 'always' })

    expect(await vault.read('Travel.md')).toBe(
      '---\ntags: [trips]\nopenwaggle: always\n---\nWindow seat.',
    )
  })

  it('logs a header that does not parse by its path, without the page text', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const vault = await testVault()
    await vault.write('Broken.md', '---\ntitle: [Secret words\n---\nMore secret words')

    expect((await vault.list()).map((note) => note.details)).toEqual(['More secret words'])
    const logged = warn.mock.calls.filter(([message]) => String(message).includes('header'))
    expect(logged).toEqual([
      [expect.stringContaining('[vault]'), expect.objectContaining({ path: 'Broken.md' })],
    ])
    expect(JSON.stringify(logged)).not.toMatch(/Secret words/i)
  })
})
