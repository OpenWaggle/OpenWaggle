import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { testVault } from './vault-test-support'

/** The page whose next in-place write fails after it truncated the file and wrote a few bytes. */
const failing = vi.hoisted(() => {
  const value: { page: string | null; dataFolder: string | null; backups: string[] } = {
    page: null,
    dataFolder: null,
    backups: [],
  }
  return value
})

vi.mock('../../platform-file-access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../platform-file-access')>()
  const writeFileSynced = (
    filePath: string,
    content: string | Uint8Array,
    options: { readonly mode?: number },
  ) => {
    if (failing.page === null || !filePath.endsWith(failing.page)) {
      return actual.writeFileSynced(filePath, content, options)
    }
    failing.page = null
    return actual.writeFileSynced(filePath, content.slice(0, 4), options).pipe(
      Effect.andThen(
        Effect.promise(async () => {
          const folder = failing.dataFolder ?? ''
          const names = await readdir(folder)
          const backups = names.filter(
            (name) => !/\.(sqlite|sqlite-\w+|write|write\.lock)$/.test(name),
          )
          failing.backups = await Promise.all(
            backups.map((name) => readFile(path.join(folder, name), 'utf8')),
          )
        }),
      ),
      Effect.andThen(Effect.fail(new Error('No space left on device'))),
    )
  }
  return { ...actual, writeFileSynced }
})

/** The data folder's files other than the index, its journal and the write lock. */
async function extraDataFiles(dataFolder: string) {
  const names = await readdir(dataFolder)
  return names.filter((name) => !/\.(sqlite|sqlite-\w+|write|write\.lock)$/.test(name))
}

describe("pinning the user's page keeps a backup until the page is rewritten (PR #650 review)", () => {
  it('puts the original bytes back when the write fails after truncating the page', async () => {
    const vault = await testVault()
    const original = '# Travel\n\nWindow seat.\nAisle on night trains.\n'
    await vault.write('Travel.md', original)
    const [page] = await vault.list()
    if (!page) throw new Error('Expected the page')
    failing.page = 'Travel.md'
    failing.dataFolder = vault.dataFolder

    await expect(vault.save({ ...page, load: 'always' })).rejects.toThrow()

    expect(failing.backups).toEqual([original])
    expect(await vault.read('Travel.md')).toBe(original)
    expect(await extraDataFiles(vault.dataFolder)).toEqual([])
    expect(await vault.files()).toEqual(['Travel.md'])
  })

  it('leaves no backup behind once the page is rewritten', async () => {
    const vault = await testVault()
    await vault.write('Travel.md', 'Window seat.')
    const [page] = await vault.list()
    if (!page) throw new Error('Expected the page')

    await vault.save({ ...page, load: 'always' })

    expect(await vault.read('Travel.md')).toBe('---\nopenwaggle: always\n---\nWindow seat.')
    expect(await extraDataFiles(vault.dataFolder)).toEqual([])
    expect(await vault.files()).toEqual(['Travel.md'])
  })
})
