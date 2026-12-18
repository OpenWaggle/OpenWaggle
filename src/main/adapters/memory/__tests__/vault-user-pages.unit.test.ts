import { appendFile, chmod, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { withProcessFileLock } from '../../mcp/process-file-lock'
import { NOW, testVault } from './vault-test-support'

const OWNER_READ_WRITE = 0o600
const PERMISSION_BITS = 0o777
const DAY_MS = 86_400_000
/** Long enough for a save to reach the write lock and wait on it. */
const SAVE_REACHES_LOCK_MS = 200

/** The vault's write lock, beside its index in the data folder. */
async function writeLockOf(dataFolder: string) {
  const index = (await readdir(dataFolder)).find((name) => name.endsWith('.sqlite'))
  if (index === undefined) throw new Error('Expected the index')
  return path.join(dataFolder, index.replace(/\.sqlite$/, '.write'))
}

describe("pinning the user's page (PR #650 review)", () => {
  // The page was written to a new file and renamed over it, so its mode and creation time went.
  it('rewrites the page in place, keeping its mode and file identity', async () => {
    const vault = await testVault()
    await vault.write('Travel.md', 'Window seat.')
    const file = path.join(vault.vault, 'Travel.md')
    await chmod(file, OWNER_READ_WRITE)
    const before = await stat(file)
    const [page] = await vault.list()
    if (!page) throw new Error('Expected the page')

    await vault.save({ ...page, load: 'always' })

    const after = await stat(file)
    expect(await vault.read('Travel.md')).toBe('---\nopenwaggle: always\n---\nWindow seat.')
    expect(after.mode & PERMISSION_BITS).toBe(OWNER_READ_WRITE)
    expect(after.ino).toBe(before.ino)
  })

  it('keeps an edit the user made while the pin waited for the write lock', async () => {
    const vault = await testVault()
    await vault.write('Travel.md', 'Window seat.')
    const [page] = await vault.list()
    if (!page) throw new Error('Expected the page')

    let pinned: Promise<unknown> = Promise.resolve()
    await withProcessFileLock(await writeLockOf(vault.dataFolder), async () => {
      pinned = vault.save({ ...page, load: 'always' })
      await new Promise((resolve) => setTimeout(resolve, SAVE_REACHES_LOCK_MS))
      await appendFile(path.join(vault.vault, 'Travel.md'), '\nAisle on night trains.')
    })
    await pinned

    expect(await vault.read('Travel.md')).toBe(
      '---\nopenwaggle: always\n---\nWindow seat.\nAisle on night trains.',
    )
  })
})

describe("changes to the user's page other than its pin (PR #650 review)", () => {
  // They resolved as saved and wrote nothing.
  it.each([
    ['an end date', { expiresAt: NOW + DAY_MS }],
    ['a confirmation', { confirmedByUserAt: NOW }],
    ['a pin with a new text', { text: 'Trips', load: 'always' }],
  ] as const)('refuses %s, and leaves the page as it was', async (_case, change) => {
    const vault = await testVault()
    await vault.write('Travel.md', 'Window seat.')
    const [page] = await vault.list()
    if (!page) throw new Error('Expected the page')

    const error = await Effect.runPromise(
      Effect.flip(vault.provider.save({ scope: PERSONAL_NOTES, note: { ...page, ...change } })),
    )

    expect(error).toMatchObject({
      reason: 'invalid',
      message: expect.stringContaining('only whether it is pinned'),
    })
    expect(await vault.read('Travel.md')).toBe('Window seat.')
  })
})
