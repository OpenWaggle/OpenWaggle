import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installWatchedPlatform } from '../../../test-support/platform-doubles'
import { restoreNodePlatformServices } from '../../../test-support/platform-file-system'
import { isGitRepository } from '../shared'
import { getGitStatus } from '../status-service'
import { git } from './commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
const AS_TESTER = ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.com']

/** Every Git command the Status read started, as its arguments joined by spaces. */
const started: string[] = []

beforeAll(() => {
  installWatchedPlatform({
    spawned: (command, args) => {
      if (command === 'git') started.push(args.join(' '))
    },
  })
})
afterAll(restoreNodePlatformServices)

let root = ''

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'openwaggle-status-repository-'))
  started.length = 0
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

async function repositoryWithCommit(name: string) {
  const repository = path.join(root, name)
  await git(root, ['init', '--quiet', '--initial-branch=main', repository])
  await writeFile(path.join(repository, 'a.txt'), 'a\n')
  await git(repository, ['add', 'a.txt'])
  await git(repository, [...AS_TESTER, 'commit', '--quiet', '-m', 'first'])
  return repository
}

/**
 * Status answers a folder Git does not read as a work tree as unavailable, exactly where the check
 * it ran first (`isGitRepository`) said so, and reads every other folder. `expected` says which
 * too, so the two cannot drift together from what a person saw before.
 */
async function expectClassified(
  folder: string,
  expected: 'repository' | 'not-git-repo' | 'folder-missing',
) {
  await expect(isGitRepository(folder)).resolves.toBe(expected === 'repository')
  const status = await getGitStatus(folder)
  if (expected === 'repository') expect(status).not.toHaveProperty('unavailable')
  else expect(status).toMatchObject({ unavailable: expected })
  return status
}

/*
 * Status ran `git rev-parse --is-inside-work-tree` before every read, a child of its own at each
 * refresh of the Changes panel. The read's own `rev-parse` now asks it first.
 */
describe('a Status read of a folder', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('that is not there is no repository', async () => {
    await expectClassified(path.join(root, 'gone'), 'folder-missing')
  })

  it('outside any repository is no repository', async () => {
    const plain = path.join(root, 'plain')
    await mkdir(plain)
    vi.stubEnv('GIT_CEILING_DIRECTORIES', root)

    await expectClassified(plain, 'not-git-repo')
  })

  it('that safe.directory refuses is no repository', async () => {
    const repository = await repositoryWithCommit('refused')
    // Git reads safe.directory only from the system, global and command-line config, and GitHub's
    // ubuntu runners set `safe.directory = *` in the system one, which exempts every repository:
    // there Git reads this one as a work tree, for `isGitRepository` as for Status. Empty system
    // and global config and no command-line entries make the refusal Git's own on every machine.
    // The test needs Git 2.35.2+, where GIT_TEST_ASSUME_DIFFERENT_OWNER came with safe.directory;
    // those versions support GIT_CONFIG_SYSTEM, GIT_CONFIG_GLOBAL and GIT_CONFIG_COUNT too.
    const noConfig = path.join(root, 'empty.gitconfig')
    await writeFile(noConfig, '')
    vi.stubEnv('GIT_CONFIG_SYSTEM', noConfig)
    vi.stubEnv('GIT_CONFIG_GLOBAL', noConfig)
    vi.stubEnv('GIT_CONFIG_COUNT', '0')
    vi.stubEnv('GIT_TEST_ASSUME_DIFFERENT_OWNER', '1')

    await expectClassified(repository, 'not-git-repo')
  })

  it('of a bare repository is no repository', async () => {
    const bare = path.join(root, 'bare.git')
    await git(root, ['init', '--quiet', '--bare', bare])

    await expectClassified(bare, 'not-git-repo')
  })

  it('inside a Git directory is no repository', async () => {
    const repository = await repositoryWithCommit('inside')

    await expectClassified(path.join(repository, '.git'), 'not-git-repo')
  })

  it('of a repository is read with its branch, from one rev-parse', async () => {
    const repository = await repositoryWithCommit('repository')
    await writeFile(path.join(repository, 'a.txt'), 'b\n')

    const status = await expectClassified(repository, 'repository')

    expect(status).toMatchObject({ branch: 'main', filesChanged: 1 })
    started.length = 0
    await getGitStatus(repository)
    expect(started.filter((args) => args.includes('rev-parse --is-inside-work-tree'))).toEqual([
      expect.stringMatching(/rev-parse --is-inside-work-tree --abbrev-ref HEAD$/u),
    ])
  })

  it('of a subfolder of a repository is read', async () => {
    const repository = await repositoryWithCommit('subfolder')
    await mkdir(path.join(repository, 'src'))

    await expectClassified(path.join(repository, 'src'), 'repository')
  })

  // HEAD fails after Git said the folder is a work tree: the branch reads as before.
  it('of a repository with no commit yet is read', async () => {
    const repository = path.join(root, 'unborn')
    await git(root, ['init', '--quiet', '--initial-branch=main', repository])
    await writeFile(path.join(repository, 'new.txt'), 'new\n')

    const status = await expectClassified(repository, 'repository')

    expect(status).toMatchObject({ branch: 'HEAD', filesChanged: 1 })
  })

  it('at a detached HEAD names the commit', async () => {
    const repository = await repositoryWithCommit('detached')
    const head = (await git(repository, ['rev-parse', '--short', 'HEAD'])).trim()
    await git(repository, ['checkout', '--quiet', '--detach'])

    const status = await expectClassified(repository, 'repository')

    expect(status).toMatchObject({ branch: `detached@${head}` })
  })

  // A repository Git cannot read is not "no repository": the read fails, as it did.
  it('of a repository whose index is broken fails the read', async () => {
    const repository = await repositoryWithCommit('broken')
    await writeFile(path.join(repository, '.git', 'index'), 'not an index')

    await expect(isGitRepository(repository)).resolves.toBe(true)
    await expect(getGitStatus(repository)).rejects.toThrow(/^Could not read the working tree/u)
  })
})
