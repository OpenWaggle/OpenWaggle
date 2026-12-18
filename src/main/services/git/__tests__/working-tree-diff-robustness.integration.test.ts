import { createHash } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { GitDiffSuccess } from '@shared/types/git'
import * as Effect from 'effect/Effect'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { systemFailure } from '../../../adapters/git/__tests__/file-system-doubles.test-support'
import {
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'
import { getGitDiff, getGitStatus } from '../status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'
import { repositoryStatus } from './repository-status.test-support'

interface Injected {
  failScratch: boolean
  failCopy: boolean
  vanishAfterStat: string | null
  streamedBytes: number
}

const injected = vi.hoisted(() => {
  const state: Injected = {
    failScratch: false,
    failCopy: false,
    vanishAfterStat: null,
    streamedBytes: 0,
  }
  return state
})

/** A modification time well before the index was written, so Git trusts its stat data. */
const PAST = new Date('2020-01-01T00:00:00Z')

beforeAll(() => {
  installFileSystemOverrides((real) => ({
    makeTempDirectory: (options) => {
      if (injected.failScratch && (options?.prefix ?? '').startsWith('openwaggle-diff-index-')) {
        const failure = { code: 'EMFILE', method: 'makeTempDirectory', path: options?.prefix ?? '' }
        return Effect.fail(systemFailure({ ...failure, message: 'EMFILE: injected' }))
      }
      return real.makeTempDirectory(options)
    },
    copyFile: (source, destination) => {
      if (injected.failCopy) {
        const failure = { code: 'EACCES', method: 'copyFile', path: source }
        return Effect.fail(systemFailure({ ...failure, message: 'EACCES: injected' }))
      }
      return real.copyFile(source, destination)
    },
    // A file that goes away right after the diff looked at it, as one can while an agent runs.
    lstat: (file) =>
      Effect.tap(real.lstat(file), () => {
        const vanishing = injected.vanishAfterStat
        return vanishing !== null && file.endsWith(vanishing)
          ? real.remove(file, { force: true })
          : Effect.void
      }),
  }))
})
afterAll(restoreNodePlatformServices)

vi.mock('../../../adapters/git/stream-git', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../adapters/git/stream-git')>()
  return {
    ...actual,
    streamGit: (...args: Parameters<typeof actual.streamGit>) => {
      const [projectPath, gitArgs, onStdout, options] = args
      return actual.streamGit(
        projectPath,
        gitArgs,
        (chunk) => {
          injected.streamedBytes += chunk.length
          onStdout(chunk)
        },
        options,
      )
    },
  }
})

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
const MIB = 1024 * 1024
const LINE = 'a line of text that fills the file\n'

afterEach(() => {
  injected.failScratch = false
  injected.failCopy = false
  injected.vanishAfterStat = null
  injected.streamedBytes = 0
})

async function workingTreeDiff(repository: string) {
  const result = await getGitDiff(repository)
  if (!result.ok) throw new Error(`The diff failed: ${result.message}`)
  return result
}

function rowOf(result: GitDiffSuccess, filePath: string) {
  const row = result.files.find((file) => file.path === filePath)
  if (row === undefined) throw new Error(`${filePath} is not listed.`)
  return row
}

async function statusCounts(repository: string, filePath: string) {
  const entry = (await getGitStatus(repository).then(repositoryStatus)).changedFiles.find(
    (file) => file.path === filePath,
  )
  return { additions: entry?.additions, deletions: entry?.deletions }
}

/** Every file under `.git` with a hash of its content. */
async function gitDirectorySnapshot(repository: string) {
  const entries = await readdir(path.join(repository, '.git'), {
    recursive: true,
    withFileTypes: true,
  })
  const files = entries.filter((entry) => entry.isFile())
  const hashed = await Promise.all(
    files.map(async (entry) => {
      const file = path.join(entry.parentPath, entry.name)
      const digest = createHash('sha256')
        .update(await readFile(file))
        .digest('hex')
      return `${path.relative(repository, file)} ${digest}`
    }),
  )
  return hashed.sort()
}

/*
 * One untracked file must never fail or empty the Changes panel, and the tracked changes it shows
 * must never depend on how the untracked files were read (review of the untracked-file rows).
 */
describe(
  'the working-tree diff when untracked files are hard to read',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it('lists a file it may not open as unreadable and shows the others', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await writeFile(path.join(repository, 'locked.txt'), 'x\n')
      await chmod(path.join(repository, 'locked.txt'), 0o000)
      await writeFile(path.join(repository, 'open.txt'), 'open\n')
      await writeFile(path.join(repository, 'seed.txt'), 'seed changed\n')

      try {
        const result = await workingTreeDiff(repository)

        expect(rowOf(result, 'locked.txt').omitted).toBe('unreadable')
        expect(rowOf(result, 'open.txt').diff).toContain('\n+open\n')
        expect(rowOf(result, 'seed.txt').diff).toContain('\n+seed changed\n')
      } finally {
        await chmod(path.join(repository, 'locked.txt'), 0o644)
      }
    })

    it('counts the untracked files Status can read when one may not be opened', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await writeFile(path.join(repository, 'locked.txt'), 'x\n')
      await chmod(path.join(repository, 'locked.txt'), 0o000)
      await writeFile(path.join(repository, 'open.txt'), 'open\n')

      try {
        expect(await statusCounts(repository, 'open.txt')).toEqual({ additions: 1, deletions: 0 })
      } finally {
        await chmod(path.join(repository, 'locked.txt'), 0o644)
      }
    })

    it('isolates a file whose required clean filter fails, as git-lfs missing on the Host does', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await writeFile(path.join(repository, '.gitattributes'), '*.bin filter=broken\n')
      // A tracked file under the filter, older than the index as in a real LFS repository.
      await writeFile(path.join(repository, 'tracked.bin'), 'tracked\n')
      await utimes(path.join(repository, 'tracked.bin'), PAST, PAST)
      await git(repository, ['add', '.gitattributes', 'tracked.bin'])
      await git(repository, ['commit', '-m', 'A filter'])
      await git(repository, ['config', 'filter.broken.clean', 'openwaggle-missing-filter %f'])
      await git(repository, ['config', 'filter.broken.required', 'true'])
      await writeFile(path.join(repository, 'asset.bin'), 'data\n')
      await writeFile(path.join(repository, 'notes.txt'), 'notes\n')

      const result = await workingTreeDiff(repository)

      expect(rowOf(result, 'asset.bin').omitted).toBe('unreadable')
      expect(rowOf(result, 'notes.txt').diff).toContain('\n+notes\n')
      expect(await statusCounts(repository, 'notes.txt')).toEqual({ additions: 1, deletions: 0 })
    })

    it('shows untracked files on both sides of a sparse checkout', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await mkdir(path.join(repository, 'inside'))
      await mkdir(path.join(repository, 'outside'))
      await writeFile(path.join(repository, 'inside', 'kept.txt'), 'kept\n')
      await writeFile(path.join(repository, 'outside', 'kept.txt'), 'kept\n')
      await git(repository, ['add', '--all'])
      await git(repository, ['commit', '-m', 'Two folders'])
      await git(repository, ['sparse-checkout', 'set', '--cone', 'inside'])
      await mkdir(path.join(repository, 'outside'), { recursive: true })
      await writeFile(path.join(repository, 'inside', 'new.txt'), 'in cone\n')
      await writeFile(path.join(repository, 'outside', 'new.txt'), 'out of cone\n')

      const result = await workingTreeDiff(repository)

      expect(rowOf(result, 'inside/new.txt').diff).toContain('\n+in cone\n')
      expect(rowOf(result, 'outside/new.txt').diff).toContain('\n+out of cone\n')
    })

    it('reads the files that are still there when one goes away before Git adds it', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await writeFile(path.join(repository, 'stays.txt'), 'stays\n')
      await writeFile(path.join(repository, 'leaves.txt'), 'leaves\n')
      injected.vanishAfterStat = 'leaves.txt'

      const result = await workingTreeDiff(repository)

      expect(rowOf(result, 'stays.txt').diff).toContain('\n+stays\n')
      expect(rowOf(result, 'leaves.txt').omitted).toBe('unreadable')
    })

    it('never lists an unchanged tracked file as deleted when a scratch copy fails', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await writeFile(path.join(repository, 'loose.txt'), 'loose\n')
      injected.failCopy = true

      const result = await workingTreeDiff(repository)

      expect(result.files.map((file) => file.path)).toEqual(['loose.txt'])
    })

    it('lists the tracked changes and marks the untracked files when no scratch index can be made', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await writeFile(path.join(repository, 'loose.txt'), 'loose\n')
      await writeFile(path.join(repository, 'seed.txt'), 'seed changed\n')
      injected.failScratch = true

      const result = await workingTreeDiff(repository)

      expect(result.files.map((file) => [file.path, file.omitted])).toEqual([
        ['loose.txt', 'unreadable'],
        ['seed.txt', undefined],
      ])
    })

    it('leaves .git as Status left it, with a split index', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await git(repository, ['config', 'core.splitIndex', 'true'])
      await git(repository, ['update-index', '--split-index'])
      await writeFile(path.join(repository, 'loose.txt'), 'loose\n')
      await writeFile(path.join(repository, 'seed.txt'), 'seed changed\n')
      await getGitStatus(repository).then(repositoryStatus)
      const before = await gitDirectorySnapshot(repository)

      await workingTreeDiff(repository)

      expect(await gitDirectorySnapshot(repository)).toEqual(before)
    })

    it('does not read untracked files once their sizes pass the budget', async () => {
      const { repository } = await createRepositoryWithWorktree()
      const lines = Math.floor((5 * MIB) / LINE.length)
      await writeFile(path.join(repository, 'first.txt'), LINE.repeat(lines))
      await writeFile(path.join(repository, 'second.txt'), LINE.repeat(lines))

      const result = await workingTreeDiff(repository)

      expect(rowOf(result, 'first.txt').omitted).toBeUndefined()
      expect(rowOf(result, 'second.txt')).toMatchObject({ omitted: 'too-large', additions: lines })
      expect(injected.streamedBytes).toBeLessThan(7 * MIB)
    })

    it('gives a file past the size threshold the line counts Status gives it', async () => {
      const { repository } = await createRepositoryWithWorktree()
      const lines = Math.ceil((9 * MIB) / LINE.length)
      await writeFile(path.join(repository, 'tracked-big.txt'), LINE.repeat(lines))
      await git(repository, ['add', 'tracked-big.txt'])
      await git(repository, ['commit', '-m', 'A big file'])
      await writeFile(path.join(repository, 'tracked-big.txt'), `${LINE.repeat(lines)}one more\n`)
      await writeFile(path.join(repository, 'untracked-big.txt'), LINE.repeat(lines + 3))

      const result = await workingTreeDiff(repository)

      for (const file of ['tracked-big.txt', 'untracked-big.txt']) {
        const row = rowOf(result, file)
        expect(row.omitted).toBe('too-large')
        expect({ additions: row.additions, deletions: row.deletions }).toEqual(
          await statusCounts(repository, file),
        )
      }
      expect(rowOf(result, 'untracked-big.txt').additions).toBe(lines + 3)
    })
  },
)
