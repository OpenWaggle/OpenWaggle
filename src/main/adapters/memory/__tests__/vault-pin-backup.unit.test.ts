import { chmod, readdir, readFile, stat, truncate, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { agentNote, testVault } from './vault-test-support'

/** The index, its journal and the write lock: every other data file is a backup. */
const INDEX_AND_LOCK = /\.(sqlite|sqlite-\w+|write|write\.lock)$/

/**
 * Writes to the file named `page` that fail: the next `failures` of them, each after truncating
 * the file and writing a few bytes. `writes` counts every write to it.
 */
const failing = vi.hoisted(() => {
  const value: {
    page: string | null
    failures: number
    dataFolder: string | null
    backups: string[]
    writes: number
  } = { page: null, failures: 0, dataFolder: null, backups: [], writes: 0 }
  return value
})

vi.mock('../../platform-file-access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../platform-file-access')>()
  const writeFileSynced = (
    filePath: string,
    content: string | Uint8Array,
    options: Parameters<typeof actual.writeFileSynced>[2],
  ) => {
    if (failing.page === null || !filePath.endsWith(failing.page)) {
      return actual.writeFileSynced(filePath, content, options)
    }
    failing.writes += 1
    if (failing.failures === 0) return actual.writeFileSynced(filePath, content, options)
    failing.failures -= 1
    return actual.writeFileSynced(filePath, content.slice(0, 4), options).pipe(
      Effect.andThen(
        Effect.promise(async () => {
          failing.backups = await backupFiles(failing.dataFolder ?? '')
        }),
      ),
      Effect.andThen(Effect.fail(new Error('No space left on device'))),
    )
  }
  return { ...actual, writeFileSynced }
})

/** An error's message and its causes' messages, outermost first. */
function messagesOf(error: unknown): string[] {
  if (!(error instanceof Error)) return []
  return [error.message, ...messagesOf(error.cause)]
}

/** The data folder's files other than the index, its journal and the write lock. */
async function backupFiles(dataFolder: string) {
  const names = await readdir(dataFolder)
  return names.filter((name) => !INDEX_AND_LOCK.test(name))
}

function failPageWrites(page: string, dataFolder: string, failures: number) {
  Object.assign(failing, { page, dataFolder, failures, writes: 0 })
}

async function pinnedPage(vault: Awaited<ReturnType<typeof testVault>>, name: string) {
  const page = (await vault.list()).find((note) => note.text === name)
  if (!page) throw new Error(`Expected ${name}`)
  return vault.save({ ...page, load: 'always' })
}

/** An edit made well after the failed write that left the backup. */
const LATER_EDIT_MS = 120_000

const READ_ONLY = 0o444
const OWNER_READ_WRITE = 0o644

/** Bytes cut from the end of a backup, as a write that did not finish leaves it. */
const CUT_BYTES = 10

const TRAVEL = '# Travel\n\nWindow seat.\nAisle on night trains.\n'

describe("pinning the user's page keeps a backup until the page is rewritten (PR #650 review)", () => {
  it('puts the original bytes back when the write fails after truncating the page', async () => {
    const vault = await testVault()
    await vault.write('Travel.md', TRAVEL)
    failPageWrites('Travel.md', vault.dataFolder, 1)

    await expect(pinnedPage(vault, 'Travel')).rejects.toThrow()

    expect(failing.backups).toHaveLength(1)
    expect(await vault.read('Travel.md')).toBe(TRAVEL)
    expect(await backupFiles(vault.dataFolder)).toEqual([])
    expect(await vault.files()).toEqual(['Travel.md'])
  })

  it('leaves no backup behind once the page is rewritten', async () => {
    const vault = await testVault()
    await vault.write('Travel.md', 'Window seat.')

    await pinnedPage(vault, 'Travel')

    expect(await vault.read('Travel.md')).toBe('---\nopenwaggle: always\n---\nWindow seat.')
    expect(await backupFiles(vault.dataFolder)).toEqual([])
    expect(await vault.files()).toEqual(['Travel.md'])
  })
})

describe('a backup left by a write that could not finish (PR #650 review)', () => {
  // A crash, or a failed put-back, left the page cut short and the backup beside the index.
  it('is put back on its page by the next write, a pin of another page', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const vault = await testVault()
    await vault.write('Travel.md', TRAVEL)
    await vault.write('Food.md', 'No coriander.')
    failPageWrites('Travel.md', vault.dataFolder, 2)
    await expect(pinnedPage(vault, 'Travel')).rejects.toThrow()
    expect(await vault.read('Travel.md')).not.toBe(TRAVEL)
    expect(await backupFiles(vault.dataFolder)).toHaveLength(1)

    await pinnedPage(vault, 'Food')

    expect(await vault.read('Travel.md')).toBe(TRAVEL)
    expect(await vault.read('Food.md')).toBe('---\nopenwaggle: always\n---\nNo coriander.')
    expect(await backupFiles(vault.dataFolder)).toEqual([])
    const logged = warn.mock.calls.filter(([message]) => String(message).includes('backup'))
    expect(logged).toEqual([
      [expect.stringContaining('[vault]'), expect.objectContaining({ path: 'Travel.md' })],
    ])
    expect(JSON.stringify(logged)).not.toMatch(/Window seat/)
    warn.mockRestore()
  })

  it('is only removed by the next write, an agent save, when its page holds the same bytes', async () => {
    const vault = await testVault()
    await vault.write('Travel.md', TRAVEL)
    failPageWrites('Travel.md', vault.dataFolder, 2)
    await expect(pinnedPage(vault, 'Travel')).rejects.toThrow()
    expect(await backupFiles(vault.dataFolder)).toHaveLength(1)
    // The person, or a sync, already put the page back as it was.
    await writeFile(path.join(vault.vault, 'Travel.md'), TRAVEL)
    const before = await stat(path.join(vault.vault, 'Travel.md'))
    failing.writes = 0

    await vault.save(agentNote({ text: 'Prefers trains.' }))

    expect(failing.writes).toBe(0)
    expect(await readFile(path.join(vault.vault, 'Travel.md'), 'utf8')).toBe(TRAVEL)
    expect((await stat(path.join(vault.vault, 'Travel.md'))).mtimeMs).toBe(before.mtimeMs)
    expect(await backupFiles(vault.dataFolder)).toEqual([])
  })

  // Putting the backup back would overwrite what the person wrote since the write failed.
  it('keeps a page edited after the failed write, and keeps the backup under a dated name', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const vault = await testVault()
    await vault.write('Travel.md', TRAVEL)
    await vault.write('Food.md', 'No coriander.')
    failPageWrites('Travel.md', vault.dataFolder, 2)
    await expect(pinnedPage(vault, 'Travel')).rejects.toThrow()
    const [left] = await backupFiles(vault.dataFolder)
    if (left === undefined) throw new Error('Expected the backup')
    const backupWritten = (await stat(path.join(vault.dataFolder, left))).mtime
    const edited = '# Travel\n\nRewritten by hand after the crash.\n'
    const page = path.join(vault.vault, 'Travel.md')
    await writeFile(page, edited)
    const later = new Date(backupWritten.getTime() + LATER_EDIT_MS)
    await utimes(page, later, later)

    await pinnedPage(vault, 'Food')

    expect(await vault.read('Travel.md')).toBe(edited)
    const kept = await backupFiles(vault.dataFolder)
    expect(kept).toEqual([expect.stringMatching(/^[0-9a-f]+\.page-backup-\d{8}T\d{6}\.\d{3}Z$/)])
    expect(await readFile(path.join(vault.dataFolder, kept[0] ?? ''), 'utf8')).toContain(TRAVEL)
    const logged = warn.mock.calls.filter(([message]) => String(message).includes('backup'))
    expect(logged).toEqual([
      [
        expect.stringContaining('[vault]'),
        expect.objectContaining({ path: 'Travel.md', keptBackup: kept[0] }),
      ],
    ])
    expect(JSON.stringify(logged)).not.toMatch(/Window seat|Rewritten by hand/)
    expect(JSON.stringify(logged)).not.toContain(vault.dataFolder)
    warn.mockRestore()
  })

  // A crash before the backup reached the disk, or a short write, left its header but not all of
  // the page: putting it back would cut the person's untouched page to a prefix of itself.
  it('leaves the page byte for byte when the backup it left was cut short', async () => {
    const vault = await testVault()
    await vault.write('Travel.md', TRAVEL)
    await vault.write('Food.md', 'No coriander.')
    failPageWrites('Travel.md', vault.dataFolder, 2)
    await expect(pinnedPage(vault, 'Travel')).rejects.toThrow()
    const [left] = await backupFiles(vault.dataFolder)
    if (left === undefined) throw new Error('Expected the backup')
    const backup = path.join(vault.dataFolder, left)
    const written = await stat(backup)
    await truncate(backup, written.size - CUT_BYTES)
    await utimes(backup, written.mtime, written.mtime)
    // The page as it was: the failed write never reached it.
    const page = path.join(vault.vault, 'Travel.md')
    await writeFile(page, TRAVEL)
    await utimes(page, written.mtime, written.mtime)

    await pinnedPage(vault, 'Food')

    expect((await readFile(page)).toString('hex')).toBe(Buffer.from(TRAVEL).toString('hex'))
    expect(await backupFiles(vault.dataFolder)).toEqual([])
  })
})

describe('a page the pin cannot write at all (PR #650 review)', () => {
  // The put-back failed as the write did, so the error said the page might be lost, and its
  // backup stayed, though the page was never touched.
  it('reports the write failure and keeps no backup when the page is read-only', async () => {
    const vault = await testVault()
    await vault.write('Travel.md', TRAVEL)
    const page = path.join(vault.vault, 'Travel.md')
    await chmod(page, READ_ONLY)
    onTestFinished(() => chmod(page, OWNER_READ_WRITE))

    const error = await pinnedPage(vault, 'Travel').then(
      () => null,
      (failure: unknown) => failure,
    )

    expect(error).not.toBeNull()
    expect(messagesOf(error).join('\n')).not.toMatch(/put back|page-backup/)
    expect(messagesOf(error).join('\n')).toMatch(/permission denied|EACCES/i)
    expect(await vault.read('Travel.md')).toBe(TRAVEL)
    expect(await backupFiles(vault.dataFolder)).toEqual([])
  })
})

describe("the backup's own write (PR #650 review)", () => {
  it('goes through a temporary file, removed when the write fails, and the page is not touched', async () => {
    const vault = await testVault()
    await vault.write('Travel.md', TRAVEL)
    failPageWrites('.page-backup.tmp', vault.dataFolder, 1)

    await expect(pinnedPage(vault, 'Travel')).rejects.toThrow()

    expect(await vault.read('Travel.md')).toBe(TRAVEL)
    expect(await backupFiles(vault.dataFolder)).toEqual([])
  })
})
