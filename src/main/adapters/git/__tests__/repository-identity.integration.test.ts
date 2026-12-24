import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
} from '../../__tests__/workspace-handoff-git.test-support'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { readRepositoryIdentity } from '../repository-identity'

const REAL_GIT = { timeout: REAL_GIT_TEST_TIMEOUT_MS }
const APP = { kind: 'remote', remote: 'github.com/team/app' }

/** A temporary folder by its real path, as Git prints it (macOS's is behind a link). */
async function scratch() {
  return fs.realpath(await temporaryTestDirectory('openwaggle-repository-identity-'))
}

/** A repository at `root/name` with one commit and, when given, an `origin`. */
async function repository(root: string, name: string, origin?: string) {
  const folder = path.join(root, name)
  await fs.mkdir(path.join(folder, 'packages', 'core'), { recursive: true })
  await git(root, ['init', '--quiet', '-b', 'main', folder])
  await gitAsTester(folder, ['commit', '--quiet', '--allow-empty', '-m', 'first'])
  if (origin !== undefined) await git(folder, ['remote', 'add', 'origin', origin])
  return folder
}

async function linkedWorktree(main: string, folder: string) {
  await git(main, ['worktree', 'add', '--quiet', '-b', path.basename(folder), folder, 'main'])
  return folder
}

describe('readRepositoryIdentity', () => {
  it(
    'gives a main checkout, its subfolders and its linked worktrees one identity',
    REAL_GIT,
    async () => {
      const root = await scratch()
      const main = await repository(root, 'app', 'git@github.com:team/app.git')
      const worktree = await linkedWorktree(main, path.join(root, 'app-feature'))

      for (const folder of [main, path.join(main, 'packages', 'core'), worktree]) {
        expect(await readRepositoryIdentity(folder)).toEqual(APP)
      }
    },
  )

  // `extensions.worktreeConfig` lets a linked worktree set remotes of its own.
  it('reads a linked worktree by its main checkout remotes, not its own', REAL_GIT, async () => {
    const root = await scratch()
    const main = await repository(root, 'app')
    await git(main, ['config', 'extensions.worktreeConfig', 'true'])
    const worktree = await linkedWorktree(main, path.join(root, 'app-feature'))
    await git(worktree, ['config', '--worktree', 'remote.origin.url', 'https://example.com/x/y'])

    expect(await git(worktree, ['remote', 'get-url', 'origin'])).toBe('https://example.com/x/y')
    expect(await readRepositoryIdentity(worktree)).toEqual(await readRepositoryIdentity(main))
  })

  it('matches clones whose remotes are written differently', REAL_GIT, async () => {
    const root = await scratch()
    const overSsh = await repository(root, 'laptop', 'ssh://git@GitHub.com:22/team/app.git')
    const overHttps = await repository(root, 'server', 'https://github.com/team/app')
    const shortened = await repository(root, 'short', 'work:app')
    await git(shortened, ['config', 'url.git@github.com:team/.insteadOf', 'work:'])

    for (const folder of [overSsh, overHttps, shortened]) {
      expect(await readRepositoryIdentity(folder)).toEqual(APP)
    }
  })

  it(
    'knows a repository with no network remote by its common git directory',
    REAL_GIT,
    async () => {
      const root = await scratch()
      const main = await repository(root, 'app')
      const worktree = await linkedWorktree(main, path.join(root, 'app-feature'))
      const other = await repository(root, 'other', path.join(root, 'app'))
      const local = { kind: 'local', commonDirectory: path.join(main, '.git') }

      expect(await readRepositoryIdentity(main)).toEqual(local)
      expect(await readRepositoryIdentity(worktree)).toEqual(local)
      expect(await readRepositoryIdentity(other)).toEqual({
        kind: 'local',
        commonDirectory: path.join(other, '.git'),
      })
    },
  )

  it('gives a submodule the identity of its own repository', REAL_GIT, async () => {
    const root = await scratch()
    const library = await repository(root, 'library')
    const main = await repository(root, 'app', 'git@github.com:team/app.git')
    await gitAsTester(main, [
      '-c',
      'protocol.file.allow=always',
      'submodule',
      'add',
      '--quiet',
      library,
      'lib',
    ])
    const submodule = path.join(main, 'lib')
    await git(submodule, ['remote', 'set-url', 'origin', 'https://example.com/team/lib.git'])

    expect(await readRepositoryIdentity(submodule)).toEqual({
      kind: 'remote',
      remote: 'http:example.com/team/lib.git',
    })
    expect(await readRepositoryIdentity(main)).toEqual(APP)
  })

  it('has no identity for a folder outside Git, a missing folder or a file', REAL_GIT, async () => {
    const root = await scratch()
    const file = path.join(root, 'notes.txt')
    await fs.writeFile(file, 'notes\n')

    expect(await readRepositoryIdentity(root)).toBeNull()
    expect(await readRepositoryIdentity(path.join(root, 'missing'))).toBeNull()
    expect(await readRepositoryIdentity(file)).toBeNull()
  })

  it(
    'reads a bare repository, a folder inside .git and a symlink to a checkout',
    REAL_GIT,
    async () => {
      const root = await scratch()
      const bare = path.join(root, 'app.git')
      await git(root, ['init', '--quiet', '--bare', bare])
      const main = await repository(root, 'app', 'https://github.com/team/app')
      const plain = await repository(root, 'plain')
      const linked = path.join(root, 'linked')
      await fs.symlink(plain, linked)

      expect(await readRepositoryIdentity(bare)).toEqual({ kind: 'local', commonDirectory: bare })
      await git(bare, ['remote', 'add', 'origin', 'git@github.com:team/app.git'])
      expect(await readRepositoryIdentity(bare)).toEqual(APP)
      expect(await readRepositoryIdentity(path.join(main, '.git', 'refs'))).toEqual(APP)
      expect(await readRepositoryIdentity(linked)).toEqual({
        kind: 'local',
        commonDirectory: path.join(plain, '.git'),
      })
    },
  )

  it('keeps a git directory whose name ends in spaces', REAL_GIT, async () => {
    const root = await scratch()
    const bare = path.join(root, 'app.git  ')
    await git(root, ['init', '--quiet', '--bare', bare])

    expect(await readRepositoryIdentity(bare)).toEqual({ kind: 'local', commonDirectory: bare })
  })

  // The identity is the URL Git fetches from, so one short name can be two repositories.
  it('tells apart remotes that insteadOf sends to different repositories', REAL_GIT, async () => {
    const root = await scratch()
    const first = await repository(root, 'first', 'work:app')
    const second = await repository(root, 'second', 'work:app')
    await git(first, ['config', 'url.git@github.com:team-a/.insteadOf', 'work:'])
    await git(second, ['config', 'url.git@github.com:team-b/.insteadOf', 'work:'])

    expect(await readRepositoryIdentity(first)).toEqual({
      kind: 'remote',
      remote: 'github.com/team-a/app',
    })
    expect(await readRepositoryIdentity(second)).toEqual({
      kind: 'remote',
      remote: 'github.com/team-b/app',
    })
  })

  // A URL may hold a newline, so a remote's URL could write a line that reads as `origin`.
  it(
    'reads origin only from its own URL, never from a line another URL writes',
    REAL_GIT,
    async () => {
      const root = await scratch()
      const forged = await repository(root, 'forged')
      const forgery = 'https://example.com/x\norigin\thttps://github.com/team/app'
      await git(forged, ['config', 'remote.mirror.url', forgery])
      const broken = await repository(root, 'broken')
      await git(broken, ['config', 'remote.origin.url', 'https://github.com/team/app\nx'])

      for (const folder of [forged, broken]) {
        expect(await readRepositoryIdentity(folder)).toEqual({
          kind: 'local',
          commonDirectory: path.join(folder, '.git'),
        })
      }
    },
  )

  it('reads the first URL origin fetches from, never its push URL', REAL_GIT, async () => {
    const root = await scratch()
    const main = await repository(root, 'app', 'https://github.com/team/app')
    await git(main, ['config', '--add', 'remote.origin.url', 'https://github.com/team/other'])
    await git(main, ['config', 'remote.origin.pushurl', 'https://github.com/team/push'])
    await git(main, [
      'config',
      'url.https://github.com/team/push-.pushInsteadOf',
      'https://github.com/team/',
    ])

    expect(await readRepositoryIdentity(main)).toEqual(APP)
  })

  it('rejects a folder whose .git file names a git directory that is gone', REAL_GIT, async () => {
    const root = await scratch()
    const folder = path.join(root, 'removed-worktree')
    await fs.mkdir(folder)
    await fs.writeFile(path.join(folder, '.git'), `gitdir: ${path.join(root, 'gone')}\n`)

    await expect(readRepositoryIdentity(folder)).rejects.toThrow(/names a Git directory/u)
  })

  it('rejects a repository Git cannot read', REAL_GIT, async () => {
    const root = await scratch()
    const main = await repository(root, 'app')
    await git(main, ['config', 'core.repositoryformatversion', '99'])

    await expect(readRepositoryIdentity(main)).rejects.toThrow(/Git exited with code 128/u)
  })
})

describe('readRepositoryIdentity and safe.directory', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('rejects a repository another user owns', REAL_GIT, async () => {
    const root = await scratch()
    const main = await repository(root, 'app', 'git@github.com:team/app.git')
    // Git reads safe.directory only from the system, global and command-line config, and GitHub's
    // ubuntu runners trust every repository in the system one; empty ones make the refusal Git's.
    const noConfig = path.join(root, 'empty.gitconfig')
    await fs.writeFile(noConfig, '')
    vi.stubEnv('GIT_CONFIG_SYSTEM', noConfig)
    vi.stubEnv('GIT_CONFIG_GLOBAL', noConfig)
    vi.stubEnv('GIT_CONFIG_COUNT', '0')
    vi.stubEnv('GIT_TEST_ASSUME_DIFFERENT_OWNER', '1')

    await expect(readRepositoryIdentity(main)).rejects.toThrow(/another user owns it/u)
  })
})
