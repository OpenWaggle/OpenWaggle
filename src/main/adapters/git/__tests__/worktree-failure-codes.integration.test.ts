import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runGit } from '../run-git'
import { createGitWorktree, removeGitWorktree } from '../worktree'
import { createFailure } from '../worktree-failures'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000

/*
 * Git prints its refusals in the person's language. The codes were read from the English words,
 * so under a translated Git ("'x' existiert bereits", "ist kein Arbeitsverzeichnis") the same
 * refusal came back as `unknown`. Each code is now read from the repository and the disk.
 *
 * The German cases need Git's German catalogue and the de_DE.UTF-8 locale. Where either is
 * missing Git prints English, and they pass as the English ones do.
 */
describe.each([
  ['English', 'C'],
  ['German', 'de_DE.UTF-8'],
])('the code of a refused worktree change, with Git speaking %s', (_language, locale) => {
  let temporaryRoot = ''
  let repository = ''
  const beside = (name: string) => path.join(temporaryRoot, name)

  async function git(cwd: string, args: string[]) {
    const result = await runGit(cwd, args)
    if (result.code !== 0) throw new Error(result.stderr)
    return result.stdout.trim()
  }

  beforeEach(async () => {
    temporaryRoot = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-worktree-codes-')),
    )
    repository = beside('repository')
    await git(temporaryRoot, ['init', '-b', 'main', repository])
    await git(repository, ['config', 'user.name', 'OpenWaggle Test'])
    await git(repository, ['config', 'user.email', 'test@openwaggle.local'])
    await fs.writeFile(path.join(repository, 'a.txt'), 'a\n')
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'initial'])
    vi.stubEnv('LC_ALL', locale)
    vi.stubEnv('LANGUAGE', locale === 'C' ? 'C' : 'de')
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const create = (name: string, branch: string, baseRef = 'main') =>
    createGitWorktree(repository, { path: beside(name), branch, baseRef })

  describe('creating one', () => {
    it(
      'answers not-git-repo for a folder that is no repository',
      async () => {
        await expect(
          createGitWorktree(temporaryRoot, { path: beside('w'), branch: 'feat', baseRef: 'main' }),
        ).resolves.toMatchObject({ ok: false, code: 'not-git-repo' })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'answers base-ref-not-found for a base that names no commit',
      async () => {
        await expect(create('w', 'feat', 'no-such-ref')).resolves.toMatchObject({
          ok: false,
          code: 'base-ref-not-found',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'answers worktree-exists for a folder that holds something',
      async () => {
        await fs.mkdir(beside('taken'))
        await fs.writeFile(path.join(beside('taken'), 'mine.txt'), 'mine\n')

        await expect(create('taken', 'feat')).resolves.toMatchObject({
          ok: false,
          code: 'worktree-exists',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    // QA round 20: with ~/.openwaggle/worktrees/<project> a plain file, the launch card said
    // worktree-exists, since reading the new folder failed with ENOTDIR as it does for a file.
    it(
      'answers worktree-path-blocked, naming the file, when a folder on the way is a file',
      async () => {
        await fs.writeFile(beside('root'), 'not a folder\n')

        const created = await create(path.join('root', 'w'), 'feat')

        expect(created).toMatchObject({ ok: false, code: 'worktree-path-blocked' })
        expect(created.ok ? '' : created.message).toBe(
          `${beside('root')} is a file, where the worktree needs a folder.`,
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'answers worktree-exists for the path of a worktree that is already there',
      async () => {
        await expect(create('w', 'feat')).resolves.toMatchObject({ ok: true })

        await expect(create('w', 'feat')).resolves.toMatchObject({
          ok: false,
          code: 'worktree-exists',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'answers branch-checked-out-elsewhere for a branch another worktree holds',
      async () => {
        await expect(create('w', 'feat')).resolves.toMatchObject({ ok: true })

        await expect(create('other', 'feat')).resolves.toMatchObject({
          ok: false,
          code: 'branch-checked-out-elsewhere',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    // createGitWorktree attaches to a branch it finds, so Git only refuses one that appeared
    // since it looked. Git's own refusal is taken here and read as createGitWorktree reads it.
    it(
      'answers branch-exists when Git refuses to make a branch that is there',
      async () => {
        const worktreePath = beside('w')
        const failed = await runGit(repository, [
          ...['worktree', 'add', '--no-track', '-b', 'main', worktreePath, 'main'],
        ])
        expect(failed.code).not.toBe(0)

        await expect(
          createFailure({
            projectPath: repository,
            worktreePath,
            branch: 'main',
            baseRef: 'main',
            createsBranch: true,
            failed,
          }),
        ).resolves.toMatchObject({ ok: false, code: 'branch-exists' })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    // Git makes the branch, then stops at a file it cannot write. The branch it left is not why.
    it(
      'answers unknown when Git stops after it made the branch',
      async () => {
        await git(repository, ['config', 'filter.gone.smudge', 'openwaggle-test-no-such-program'])
        await git(repository, ['config', 'filter.gone.clean', 'cat'])
        await git(repository, ['config', 'filter.gone.required', 'true'])
        await fs.writeFile(path.join(repository, '.gitattributes'), '*.bin filter=gone\n')
        await fs.writeFile(path.join(repository, 'a.bin'), 'a\n')
        await git(repository, ['add', '.'])
        await git(repository, ['commit', '-m', 'a filtered file'])

        await expect(create('w', 'feat')).resolves.toMatchObject({ ok: false, code: 'unknown' })
        await expect(git(repository, ['branch', '--list', 'feat'])).resolves.toContain('feat')
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })

  describe('removing one', () => {
    it(
      'answers not-git-repo for a folder that is no repository',
      async () => {
        await expect(
          removeGitWorktree(temporaryRoot, { path: beside('w') }),
        ).resolves.toMatchObject({ ok: false, code: 'not-git-repo' })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'answers not-found for a path that is no worktree of the repository',
      async () => {
        await fs.mkdir(beside('plain-folder'))

        await expect(
          removeGitWorktree(repository, { path: beside('plain-folder') }),
        ).resolves.toMatchObject({ ok: false, code: 'not-found' })
        await expect(
          removeGitWorktree(repository, { path: beside('gone') }),
        ).resolves.toMatchObject({ ok: false, code: 'not-found' })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'answers dirty-worktree for a worktree with a file nobody committed',
      async () => {
        await expect(create('w', 'feat')).resolves.toMatchObject({ ok: true })
        await fs.writeFile(path.join(beside('w'), 'new.txt'), 'new\n')

        await expect(removeGitWorktree(repository, { path: beside('w') })).resolves.toMatchObject({
          ok: false,
          code: 'dirty-worktree',
        })
        await expect(fs.readFile(path.join(beside('w'), 'new.txt'), 'utf8')).resolves.toBe('new\n')
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'answers unknown for a locked worktree and for the main checkout',
      async () => {
        await expect(create('w', 'feat')).resolves.toMatchObject({ ok: true })
        // A person's lock in place of the one OpenWaggle puts on every worktree it makes.
        await git(repository, ['worktree', 'unlock', beside('w')])
        await git(repository, ['worktree', 'lock', beside('w')])

        await expect(removeGitWorktree(repository, { path: beside('w') })).resolves.toMatchObject({
          ok: false,
          code: 'unknown',
        })
        await expect(removeGitWorktree(repository, { path: repository })).resolves.toMatchObject({
          ok: false,
          code: 'unknown',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })
})
