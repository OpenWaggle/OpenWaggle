import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGitDiff, getGitStatus } from '../status-service'
import { stageAllGitChanges } from '../working-tree-service'
import { readRevertAllCandidate, revertAllConfirmed } from '../working-tree-revert'
import {
  createRepositoryWithSubmodule,
  createRepositoryWithWorktree,
  git,
} from './commit.test-harness'
import { repositoryStatus } from './repository-status.test-support'

const recorded = vi.hoisted(() => {
  const commands: (readonly string[])[] = []
  return { commands }
})

vi.mock('../../../adapters/git/run-git', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../adapters/git/run-git')>()
  return {
    ...actual,
    runGit: (...args: Parameters<typeof actual.runGit>) => {
      recorded.commands.push(args[1])
      return actual.runGit(...args)
    },
  }
})

vi.mock('../../../adapters/git/stream-git', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../adapters/git/stream-git')>()
  return {
    ...actual,
    streamGit: (...args: Parameters<typeof actual.streamGit>) => {
      recorded.commands.push(args[1])
      return actual.streamGit(...args)
    },
    streamGitOutput: (...args: Parameters<typeof actual.streamGitOutput>) => {
      recorded.commands.push(args[1])
      return actual.streamGitOutput(...args)
    },
  }
})

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
const UNTRACKED = ['loose.txt', 'generated/one.js', 'generated/deep/two.js']

afterEach(() => {
  recorded.commands.length = 0
  vi.unstubAllEnvs()
})

/** The walk of untracked files that `status.showUntrackedFiles=no` exists to avoid. */
function walksUntrackedFiles(command: readonly string[]) {
  return command.includes('ls-files') && (command.includes('--others') || command.includes('-o'))
}

async function exists(file: string) {
  return access(file).then(
    () => true,
    () => false,
  )
}

/** A tracked change, an untracked file and an untracked folder. */
async function treeWithUntrackedFiles() {
  const { repository } = await createRepositoryWithWorktree()
  await writeFile(path.join(repository, 'seed.txt'), 'changed\n')
  await mkdir(path.join(repository, 'generated', 'deep'), { recursive: true })
  for (const file of UNTRACKED) await writeFile(path.join(repository, file), `${file}\n`)
  return repository
}

async function listedPaths(repository: string) {
  const diff = await getGitDiff(repository)
  if (!diff.ok) throw new Error(diff.message)
  const status = await getGitStatus(repository).then(repositoryStatus)
  return {
    tree: diff.files.map((file) => file.path),
    status: status.changedFiles.map((file) => file.path).sort(),
    notes: { notListed: diff.untrackedNotListed, unavailable: diff.untrackedUnavailable },
  }
}

/** A global Git config file kept inside `.git`, so it is no untracked file and goes with the repository. */
async function useGlobalConfig(repository: string, value: string) {
  const globalConfig = path.join(repository, '.git', 'openwaggle-test-global-config')
  await writeFile(globalConfig, '')
  await git(repository, ['config', '--file', globalConfig, 'status.showUntrackedFiles', value])
  vi.stubEnv('GIT_CONFIG_GLOBAL', globalConfig)
}

describe(
  'a repository whose Git sets status.showUntrackedFiles to no',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it.each(['no', 'false'])(
      'leaves untracked files out of the tree, Status, Stage all and Revert all (%s)',
      async (value) => {
        const repository = await treeWithUntrackedFiles()
        await git(repository, ['config', 'status.showUntrackedFiles', value])

        const listed = await listedPaths(repository)

        expect(listed).toEqual({
          tree: ['seed.txt'],
          status: ['seed.txt'],
          notes: { notListed: undefined, unavailable: undefined },
        })
        expect(recorded.commands.filter(walksUntrackedFiles)).toEqual([])

        expect((await stageAllGitChanges(repository)).ok).toBe(true)
        expect(await git(repository, ['diff', '--cached', '--name-only'])).toBe('seed.txt\n')
        const unstaged = await git(repository, ['ls-files', '--others', '--exclude-standard'])
        expect(unstaged.split('\n').filter(Boolean).sort()).toEqual([...UNTRACKED].sort())

        const candidate = await readRevertAllCandidate(repository)
        expect(candidate.keepsUntrackedFiles).toBe(true)
        const reverted = await Effect.runPromise(
          revertAllConfirmed(repository, candidate.fingerprint),
        )
        expect(reverted.ok).toBe(true)
        expect(await readFile(path.join(repository, 'seed.txt'), 'utf8')).toBe('seed\n')
        for (const file of UNTRACKED) expect(await exists(path.join(repository, file))).toBe(true)
      },
    )

    it('lists no untracked folder that replaced a deleted tracked file', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await git(repository, ['config', 'status.showUntrackedFiles', 'no'])
      await rm(path.join(repository, 'seed.txt'))
      await mkdir(path.join(repository, 'seed.txt'))
      await writeFile(path.join(repository, 'seed.txt', 'inner.txt'), 'inner\n')

      const listed = await listedPaths(repository)

      expect([listed.tree, listed.status]).toEqual([['seed.txt'], ['seed.txt']])
      expect(recorded.commands.filter(walksUntrackedFiles)).toEqual([])
    })

    it('follows the setting from the global config', async () => {
      const repository = await treeWithUntrackedFiles()
      await useGlobalConfig(repository, 'no')

      expect((await listedPaths(repository)).tree).toEqual(['seed.txt'])
      expect((await readRevertAllCandidate(repository)).keepsUntrackedFiles).toBe(true)
    })

    it('lists untracked files when the repository sets normal over a global no', async () => {
      const repository = await treeWithUntrackedFiles()
      await useGlobalConfig(repository, 'no')
      await git(repository, ['config', 'status.showUntrackedFiles', 'normal'])

      const listed = await listedPaths(repository)

      expect(listed.tree).toEqual([...UNTRACKED, 'seed.txt'].sort())
      expect(listed.status).toEqual(listed.tree)
      expect((await readRevertAllCandidate(repository)).keepsUntrackedFiles).toBe(false)
    })

    it('stops Revert all rather than delete an untracked file in a folder that replaced a tracked file', async () => {
      // `reset --hard` restores `a.txt` by deleting the folder, with the untracked file in it.
      const repository = await treeWithUntrackedFiles()
      await writeFile(path.join(repository, 'a.txt'), 'a\n')
      await git(repository, ['add', 'a.txt'])
      await git(repository, ['commit', '-m', 'A file'])
      await git(repository, ['rm', '--quiet', 'a.txt'])
      await mkdir(path.join(repository, 'a.txt'))
      await writeFile(path.join(repository, 'a.txt', 'staged.txt'), 'staged\n')
      await git(repository, ['add', 'a.txt/staged.txt'])
      await writeFile(path.join(repository, 'a.txt', 'kept.txt'), 'kept\n')
      await git(repository, ['config', 'status.showUntrackedFiles', 'no'])

      const candidate = await readRevertAllCandidate(repository)
      const reverted = await Effect.runPromise(
        revertAllConfirmed(repository, candidate.fingerprint),
      )

      expect(reverted).toMatchObject({ ok: false, code: 'unsafe-revert' })
      expect(await exists(path.join(repository, 'a.txt', 'kept.txt'))).toBe(true)
    })

    it('reverts nothing when the setting changed after the person confirmed', async () => {
      const repository = await treeWithUntrackedFiles()
      await git(repository, ['config', 'status.showUntrackedFiles', 'no'])
      const candidate = await readRevertAllCandidate(repository)
      await git(repository, ['config', 'status.showUntrackedFiles', 'normal'])

      const reverted = await Effect.runPromise(
        revertAllConfirmed(repository, candidate.fingerprint),
      )

      expect(reverted).toMatchObject({ ok: false, code: 'changed' })
      for (const file of UNTRACKED) expect(await exists(path.join(repository, file))).toBe(true)
    })

    it.each([
      ['unset', null],
      ['none', 'none'],
    ])(
      'leaves out a submodule whose only change is untracked content, as Status does (diff.ignoreSubmodules %s)',
      async (_label, ignoreSubmodules) => {
        const repository = await createRepositoryWithSubmodule()
        await git(repository, ['config', 'status.showUntrackedFiles', 'no'])
        if (ignoreSubmodules !== null) {
          await git(repository, ['config', 'diff.ignoreSubmodules', ignoreSubmodules])
        }
        await writeFile(path.join(repository, 'library', 'untracked.txt'), 'untracked\n')

        const onlyUntracked = await listedPaths(repository)
        await writeFile(path.join(repository, 'library', 'lib.txt'), 'lib changed\n')
        const modified = await listedPaths(repository)

        expect([onlyUntracked.tree, onlyUntracked.status]).toEqual([[], []])
        expect([modified.tree, modified.status]).toEqual([['library'], ['library']])
      },
    )
  },
)
