import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createHandoffRepository,
  git,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

/*
 * Git reads some of its settings from the environment, which the app inherits from the shell or
 * the Git hook that started it: these cases set them for the handoff only.
 */
describe('a Workspace handoff under an inherited Git environment', () => {
  let temporaryRoot = ''
  let repository = ''
  const at = (...names: string[]) => path.join(repository, ...names)

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function handOffUnder(environment: Readonly<Record<string, string>>) {
    for (const [name, value] of Object.entries(environment)) vi.stubEnv(name, value)
    try {
      return await handOffToNewWorktree({ temporaryRoot, repository })
    } finally {
      vi.unstubAllEnvs()
    }
  }

  // GIT_DIFF_OPTS wins over --unified: with -u0 git apply refused the hunk, as under diff.context=0.
  it(
    'carries an edit inside a file under GIT_DIFF_OPTS=-u0',
    async () => {
      await fs.writeFile(at('src', 'e.txt'), 'one\ntwo\nthree\n')
      await git(repository, ['commit', '--all', '-m', 'three lines'])
      await fs.writeFile(at('src', 'e.txt'), 'one\nTWO\nthree\n')

      const target = await handOffUnder({ GIT_DIFF_OPTS: '-u0' })

      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe(
        'one\nTWO\nthree\n',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * Git gives a hook these variables, and they win over the folder a command runs in. Inherited
   * from a hook of another repository, they sent the handoff's commands there: it was refused, or
   * it passed with the target's index never written.
   */
  it.each([
    ['GIT_DIR', '.git'],
    ['GIT_WORK_TREE', ''],
    ['GIT_INDEX_FILE', '.git/index'],
    ['GIT_COMMON_DIR', '.git'],
    ['GIT_OBJECT_DIRECTORY', '.git/objects'],
  ])(
    'carries staged and unstaged work when %s names another repository',
    async (variable, inOther) => {
      const other = path.join(temporaryRoot, 'other')
      await git(temporaryRoot, ['init', '-b', 'main', other])
      await fs.writeFile(path.join(other, 'theirs.txt'), 'theirs\n')
      await git(other, ['add', '.'])
      await git(other, ['-c', 'user.name=Other', '-c', 'user.email=o@o', 'commit', '-m', 'other'])
      await fs.writeFile(at('added.txt'), 'added\n')
      await git(repository, ['add', 'added.txt'])
      await fs.writeFile(at('src', 'e.txt'), 'two\n')
      const work = ['A  added.txt', ' M src/e.txt'].join('\n')

      const target = await handOffUnder({ [variable]: path.join(other, inOther) })

      await expect(git(target, ['status', '--porcelain'])).resolves.toBe(work)
      await expect(git(repository, ['status', '--porcelain'])).resolves.toBe(work)
      await expect(git(other, ['status', '--porcelain'])).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * More of what Git sets for a hook: the tree its attributes come from, the quarantine of a push
   * being received (no ref can be written inside one) and the dates of the commit being made.
   * Each stopped the handoff.
   */
  it.each([
    ['GIT_ATTR_SOURCE', 'a-ref-that-is-not-there'],
    ['GIT_QUARANTINE_PATH', '/tmp'],
    ['GIT_AUTHOR_DATE', 'not a date'],
    ['GIT_COMMITTER_DATE', 'not a date'],
  ])(
    'carries staged and unstaged work under an inherited %s',
    async (variable, value) => {
      await fs.writeFile(at('added.txt'), 'added\n')
      await git(repository, ['add', 'added.txt'])
      await fs.writeFile(at('src', 'e.txt'), 'two\n')

      const target = await handOffUnder({ [variable]: value })

      await expect(git(target, ['status', '--porcelain'])).resolves.toBe(
        ['A  added.txt', ' M src/e.txt'].join('\n'),
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /** Another repository, with one commit that holds `theirs.txt` with `content`. */
  async function otherRepository(content: string) {
    const other = path.join(temporaryRoot, 'other')
    await git(temporaryRoot, ['init', '-b', 'main', other])
    await fs.writeFile(path.join(other, 'theirs.txt'), content)
    await git(other, ['add', '.'])
    await git(other, ['-c', 'user.name=Other', '-c', 'user.email=o@o', 'commit', '-m', 'other'])
    return other
  }

  // Git took the file's object as stored, in the other repository, and the snapshot named an
  // object its own repository did not hold.
  it(
    'stores what it snapshots in its own repository under GIT_ALTERNATE_OBJECT_DIRECTORIES',
    async () => {
      const other = await otherRepository('the same bytes\n')
      await fs.writeFile(at('src', 'e.txt'), 'the same bytes\n')

      await handOffUnder({
        GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(other, '.git', 'objects'),
      })

      const snapshot = 'refs/openwaggle/workspace-handoffs/workspace-config'
      await expect(git(repository, ['cat-file', 'blob', `${snapshot}:src/e.txt`])).resolves.toBe(
        'the same bytes',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // What `git -c core.excludesFile=... commit` hands to its hooks: its ignore rules became the
  // handoff's, and a new file they match stayed behind.
  it(
    'carries a new file under a GIT_CONFIG_PARAMETERS whose ignore rules match it',
    async () => {
      const rules = path.join(temporaryRoot, 'rules')
      await fs.writeFile(rules, 'new.txt\n')
      await fs.writeFile(at('new.txt'), 'new\n')

      const target = await handOffUnder({ GIT_CONFIG_PARAMETERS: `'core.excludesFile=${rules}'` })

      await expect(fs.readFile(path.join(target, 'new.txt'), 'utf8')).resolves.toBe('new\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A snapshot's commits get their dates from OpenWaggle, as they get their names: under another
  // time zone they would read +0900.
  it(
    'dates the snapshot commits itself',
    async () => {
      await fs.writeFile(at('src', 'e.txt'), 'two\n')

      await handOffUnder({ TZ: 'Asia/Tokyo' })

      const snapshot = 'refs/openwaggle/workspace-handoffs/workspace-config'
      for (const commit of [snapshot, `${snapshot}^`, `${snapshot}^2`]) {
        await expect(
          git(repository, ['log', '-1', '--date=raw', '--format=%an %ad / %cn %cd', commit]),
        ).resolves.toMatch(/^OpenWaggle \d+ \+0000 \/ OpenWaggle \d+ \+0000$/u)
      }
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The snapshot named the whole tree as ":/", which this variable makes a literal file name.
  it(
    'carries an edit and a new file under GIT_LITERAL_PATHSPECS=1',
    async () => {
      await fs.writeFile(at('src', 'e.txt'), 'two\n')
      await fs.writeFile(at('new.txt'), 'new\n')

      const target = await handOffUnder({ GIT_LITERAL_PATHSPECS: '1' })

      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('two\n')
      await expect(fs.readFile(path.join(target, 'new.txt'), 'utf8')).resolves.toBe('new\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
