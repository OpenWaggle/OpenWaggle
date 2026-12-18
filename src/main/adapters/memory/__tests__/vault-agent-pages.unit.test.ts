import { chmod, mkdir, readdir, rename, symlink } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, onTestFinished } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { agentNote, headerOf, testVault } from './vault-test-support'

const READ_AND_LIST_ONLY = 0o555
const OWNER_ALL = 0o755

describe("the agent's own pages (#622 decision 24)", () => {
  it('saves a note as a page in OpenWaggle/ named after it, and lists it back', async () => {
    const vault = await testVault()
    const note = agentNote({ details: 'Even when the user writes in English.' })

    await vault.save(note)

    expect(await vault.files()).toEqual(['OpenWaggle/Answers in Spanish.md'])
    expect(await vault.list()).toEqual([note])
  })

  it('keeps an on-demand note without the openwaggle property, and names a clash with a number', async () => {
    const vault = await testVault()
    await vault.write('OpenWaggle/Prefers tea.md', 'The user wrote this one.')
    const note = agentNote({ text: 'Prefers tea', load: 'on-demand' })

    await vault.save(note)

    const page = await vault.read('OpenWaggle/Prefers tea 2.md')
    expect(headerOf(page)).not.toHaveProperty('openwaggle')
    expect((await vault.list()).find((held) => held.id === note.id)).toEqual(note)
  })

  it('keeps a page the agent wrote as its own after it is renamed or moved inside its folder', async () => {
    const vault = await testVault()
    const note = agentNote()
    await vault.save(note)
    await mkdir(path.join(vault.vault, 'OpenWaggle', 'Archive'))
    await rename(
      path.join(vault.vault, 'OpenWaggle', 'Answers in Spanish.md'),
      path.join(vault.vault, 'OpenWaggle', 'Archive', 'Language.md'),
    )

    expect(await vault.list()).toEqual([note])
    await vault.save({ ...note, details: 'Unless asked.' })
    expect(await vault.files()).toEqual(['OpenWaggle/Archive/Language.md'])
  })

  it("reads a page moved out of the agent's folder as the user's, read-only", async () => {
    const vault = await testVault()
    const note = agentNote()
    await vault.save(note)
    await rename(
      path.join(vault.vault, 'OpenWaggle', 'Answers in Spanish.md'),
      path.join(vault.vault, 'Answers in Spanish.md'),
    )

    const [moved] = await vault.list()

    expect(moved).toMatchObject({ text: 'Answers in Spanish', readOnly: true })
    expect(moved?.id).not.toBe(note.id)
  })

  it('writes in the agent folder the user chose', async () => {
    const vault = await testVault({ settings: { agentFolder: 'Agent/Memory' } })

    await vault.save(agentNote())

    expect(await vault.files()).toEqual(['Agent/Memory/Answers in Spanish.md'])
  })

  it('replaces a corrected page with one named after the new text, leaving none of the old text', async () => {
    const vault = await testVault()
    const old = agentNote({ text: 'Lives in Porto.', details: 'Near the river.' })
    await vault.save(old)
    const corrected = agentNote({ text: 'Lives in Lisbon.' })

    const receipt = await vault.save(corrected, { replaces: [old] })

    expect(receipt.replaced).toEqual([old.id])
    expect(await vault.files()).toEqual(['OpenWaggle/Lives in Lisbon.md'])
    expect(await vault.list()).toEqual([corrected])
    expect(await vault.read('OpenWaggle/Lives in Lisbon.md')).not.toMatch(/Porto|river/)
  })

  it('renames a page whose text changed when it still has the name OpenWaggle gave it', async () => {
    const vault = await testVault()
    const note = agentNote({ text: 'Likes tea.' })
    await vault.save(note)

    await vault.save({ ...note, text: 'Likes green tea.' })

    expect(await vault.files()).toEqual(['OpenWaggle/Likes green tea.md'])
  })

  it('removes only its own pages', async () => {
    const vault = await testVault()
    const note = agentNote()
    await vault.save(note)

    const { deleted } = await Effect.runPromise(
      vault.provider.delete({ scope: PERSONAL_NOTES, ids: [note.id] }),
    )

    expect(deleted).toEqual([note.id])
    expect(await vault.files()).toEqual([])
  })

  // PR #650 review: the write lock sat at the vault's top, outside the agent's folder.
  it("writes nothing outside the agent's folder, so a vault whose top cannot be written still saves", async () => {
    const vault = await testVault()
    await mkdir(path.join(vault.vault, 'OpenWaggle'))
    await chmod(vault.vault, READ_AND_LIST_ONLY)
    onTestFinished(() => chmod(vault.vault, OWNER_ALL))

    await vault.save(agentNote())

    expect(await vault.files()).toEqual(['OpenWaggle/Answers in Spanish.md'])
  })

  // PR #650 review: folders were made before the check, so a linked middle folder made some outside.
  it('creates nothing outside the vault when a folder on the way to the agent folder links out', async () => {
    const vault = await testVault({ settings: { agentFolder: 'Agent/Memory/Notes' } })
    const outside = await temporaryTestDirectory('vault-outside-')
    await symlink(outside, path.join(vault.vault, 'Agent'))

    const error = await Effect.runPromise(
      Effect.flip(vault.provider.save({ scope: PERSONAL_NOTES, note: agentNote() })),
    )

    expect(error.message).toMatch(/outside the vault/)
    expect(await readdir(outside)).toEqual([])
  })

  // PR #650 review: any name starting with `..` read as outside the vault.
  it('writes in a folder whose name starts with two dots', async () => {
    const vault = await testVault({ settings: { agentFolder: '..notes' } })

    await vault.save(agentNote())

    expect(await readdir(path.join(vault.vault, '..notes'))).toEqual(['Answers in Spanish.md'])
  })

  it('refuses to write through an agent folder that links out of the vault', async () => {
    const vault = await testVault()
    const outside = await temporaryTestDirectory('vault-outside-')
    await symlink(outside, path.join(vault.vault, 'OpenWaggle'))

    const error = await Effect.runPromise(
      Effect.flip(vault.provider.save({ scope: PERSONAL_NOTES, note: agentNote() })),
    )

    expect(error.message).toMatch(/outside the vault/)
    expect(await vault.files()).toEqual([])
  })
})

describe("the user's pages are read-only", () => {
  it.each([
    ['replaced by a correction', 'save'],
    ['deleted', 'delete'],
  ])('a page the user wrote cannot be %s; nothing changes', async (_case, operation) => {
    const vault = await testVault()
    await vault.write('Travel.md', 'Window seat.')
    const [page] = await vault.list()
    if (!page) throw new Error('Expected the page')

    const error =
      operation === 'save'
        ? await Effect.runPromise(
            Effect.flip(
              vault.provider.save({
                scope: PERSONAL_NOTES,
                note: agentNote(),
                replaces: [page.id],
              }),
            ),
          )
        : await Effect.runPromise(
            Effect.flip(vault.provider.delete({ scope: PERSONAL_NOTES, ids: [page.id] })),
          )

    expect(error).toMatchObject({
      reason: 'invalid',
      message: expect.stringContaining('is a page the user wrote'),
    })
    expect(await vault.files()).toEqual(['Travel.md'])
    expect(await vault.read('Travel.md')).toBe('Window seat.')
  })

  it("refuses an edit of a user page's text", async () => {
    const vault = await testVault()
    await vault.write('Travel.md', 'Window seat.')
    const [page] = await vault.list()
    if (!page) throw new Error('Expected the page')

    const error = await Effect.runPromise(
      Effect.flip(
        vault.provider.save({ scope: PERSONAL_NOTES, note: { ...page, details: 'Aisle.' } }),
      ),
    )

    expect(error.reason).toBe('invalid')
    expect(await vault.read('Travel.md')).toBe('Window seat.')
  })

  it('pins and unpins a page by its openwaggle property, keeping every other key and the text', async () => {
    const vault = await testVault()
    const original =
      '---\n# my travel page\ntags: [trips]   # keep\naliases:\n  - Trips\n---\n\nWindow seat.\n\n'
    await vault.write('Travel.md', original)
    await vault.write('Plain.md', 'No header.')
    const pages = await vault.list()

    for (const page of pages) await vault.save({ ...page, load: 'always' })

    expect(await vault.read('Travel.md')).toBe(
      '---\n# my travel page\ntags: [trips]   # keep\naliases:\n  - Trips\nopenwaggle: always\n---\n\nWindow seat.\n\n',
    )
    expect(await vault.read('Plain.md')).toBe('---\nopenwaggle: always\n---\nNo header.')
    expect((await vault.list({ load: 'always' })).map((page) => page.text).sort()).toEqual([
      'Plain',
      'Travel',
    ])

    for (const page of await vault.list()) await vault.save({ ...page, load: 'on-demand' })

    expect(await vault.read('Travel.md')).toBe(original)
    expect(await vault.read('Plain.md')).toBe('No header.')
  })
})
