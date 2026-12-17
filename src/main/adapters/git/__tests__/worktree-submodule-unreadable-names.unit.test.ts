import * as Effect from 'effect/Effect'
import type { DirectoryEntry } from 'effect/FileSystem'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'

/** Bytes that are not UTF-8, as Linux allows in a name: `B` and 0xFF. */
const NOT_UTF8 = Buffer.from([0x42, 0xff])
const COMMIT = 'a'.repeat(40)

const listings = vi.hoisted(() => ({
  index: Buffer.alloc(0),
  ignored: '',
  modules: new Array<string>(),
}))

vi.mock('../stream-git', async (importOriginal) => {
  const original = await importOriginal<typeof import('../stream-git')>()
  return {
    ...original,
    // The ignored folders for `ls-files --ignored`, the index for any other listing.
    streamGit: (_folder: string, args: readonly string[], onStdout: (chunk: Buffer) => void) => {
      onStdout(args.includes('--ignored') ? Buffer.from(listings.ignored) : listings.index)
      return Promise.resolve({ code: 0, stdout: '', stderr: '' })
    },
  }
})

beforeAll(() => {
  // The modules folder lists `listings.modules`; any folder below it is empty.
  installFileSystemOverrides(() => ({
    readDirectoryEntries: (target) =>
      Effect.succeed(
        target.endsWith('/modules')
          ? listings.modules.map((name) => {
              const entry: DirectoryEntry = { name, type: 'Directory' }
              return entry
            })
          : [],
      ),
  }))
})
afterAll(restoreNodePlatformServices)

const { ignoredRepository, readSubmoduleIndex, trackedRepository } =
  await import('../worktree-submodule-checks')
const { repositoriesNotCheckedOut } = await import('../workspace-handoff-submodule-state')

/** One entry of `git ls-files --stage -v -z`, its path given as bytes. */
const indexEntry = (mode: string, name: Buffer) =>
  Buffer.concat([Buffer.from(`H ${mode} ${COMMIT} 0\t`), name, Buffer.from('\0')])

beforeEach(() => {
  listings.index = Buffer.alloc(0)
  listings.ignored = ''
  listings.modules = []
})

/*
 * Review round 7 of #610 (A-P3). On Linux a name may hold bytes that are not UTF-8, and it was read
 * with U+FFFD in their place: a path that is not on disk, so a submodule read as not checked out
 * with an empty folder, and a folder as holding no repository, and Git was forced. Each such name
 * now throws, which keeps the worktree as one whose submodules could not be checked.
 */
describe('a worktree whose names are not UTF-8', () => {
  it('cannot be read when a submodule in its index has such a name', async () => {
    listings.index = indexEntry('160000', NOT_UTF8)

    await expect(readSubmoduleIndex('/worktree')).rejects.toThrow('is not UTF-8')
  })

  it('cannot be checked for a repository in a tracked folder with such a name', async () => {
    listings.index = indexEntry('100644', Buffer.concat([NOT_UTF8, Buffer.from('/file.txt')]))
    const { trackedFolders } = await readSubmoduleIndex('/worktree')

    await expect(trackedRepository('/worktree', trackedFolders)).rejects.toThrow('is not UTF-8')
  })

  it('cannot be checked for a repository in an ignored folder with such a name', async () => {
    listings.ignored = `${NOT_UTF8.toString('utf8')}/\0`

    await expect(ignoredRepository('/worktree')).rejects.toThrow('is not UTF-8')
  })

  it('cannot have its modules folder read when an entry there has such a name', async () => {
    listings.modules = [NOT_UTF8.toString('utf8')]

    await expect(
      repositoriesNotCheckedOut(
        [{ gitDir: '/repository/.git/worktrees/wt', prefix: '' }],
        new Set(),
      ),
    ).rejects.toThrow('is not UTF-8')
  })
})
