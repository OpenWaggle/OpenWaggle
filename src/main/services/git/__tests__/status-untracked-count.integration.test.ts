import { chmod, mkdir, readFile, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGitDiff, getGitStatus } from '../status-service'
import { filesOfFailedFilter } from '../repository-root'
import { countAllUntrackedLines } from '../untracked-files'
import { createRepositoryWithWorktree, git } from './commit.test-harness'
import { repositoryStatus } from './repository-status.test-support'

const stand = vi.hoisted(() => ({
  /** Fail every `git add` as Git older than 2.44 fails one given `:(attr:…)` pathspec magic. */
  refuseAttrMagic: false,
  /** Fail every `git add --all` before it starts, as an argument list past the system limit does. */
  failAddAll: false,
  /** The environment overrides of each Git command run on a scratch index. */
  scratchEnvs: new Array<Readonly<Record<string, string>>>(),
}))

vi.mock('../shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../shared')>()
  return {
    ...actual,
    runGit: async (...args: Parameters<typeof actual.runGit>) => {
      const [, gitArgs, options] = args
      const pathspecs = [...gitArgs, ...(options?.input?.split('\0') ?? [])]
      if (options?.env?.GIT_INDEX_FILE !== undefined) stand.scratchEnvs.push(options.env)
      if (gitArgs.includes('add') && stand.failAddAll && gitArgs.includes('--all')) {
        return { code: 1, stdout: '', stderr: 'spawn E2BIG' }
      }
      if (gitArgs.includes('add') && stand.refuseAttrMagic && pathspecs.some(isAttrMagic)) {
        return {
          code: 128,
          stdout: '',
          stderr: "fatal: pathspec magic not supported by this command: 'attr'",
        }
      }
      return actual.runGit(...args)
    },
  }
})

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
/** A modification time well before the index was written, so Git trusts its stat data. */
const PAST = new Date('2020-01-01T00:00:00Z')
/** More than the exclusion pathspecs a count gives Git. */
const TOO_MANY_UNREADABLE = 1_001

function isAttrMagic(pathspec: string) {
  return pathspec.startsWith(':(') && pathspec.includes('attr:')
}

afterEach(() => {
  stand.refuseAttrMagic = false
  stand.failAddAll = false
  stand.scratchEnvs.length = 0
  vi.unstubAllEnvs()
})

/** A repository whose `*.bin` files need a required clean filter that is not installed. */
async function repositoryWithBrokenFilter() {
  const { repository } = await createRepositoryWithWorktree()
  await writeFile(path.join(repository, '.gitattributes'), '*.bin filter=broken\n')
  await writeFile(path.join(repository, 'tracked.bin'), 'tracked\n')
  await utimes(path.join(repository, 'tracked.bin'), PAST, PAST)
  await git(repository, ['add', '.gitattributes', 'tracked.bin'])
  await git(repository, ['commit', '-m', 'A filter'])
  await git(repository, ['config', 'filter.broken.clean', 'openwaggle-missing-filter %f'])
  await git(repository, ['config', 'filter.broken.required', 'true'])
  await writeFile(path.join(repository, 'asset.bin'), 'data\n')
  await writeFile(path.join(repository, 'notes.txt'), 'one\ntwo\n')
  return repository
}

describe('Status line counts of untracked files', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  /*
   * Git 2.53 crashed (SIGSEGV) adding to, or diffing, a copy of a sparse index that gains an
   * untracked file outside the cone: Status then counted 0 lines for every untracked file.
   */
  it('counts the untracked files of a sparse-index repository, outside the cone too', async () => {
    const { repository } = await createRepositoryWithWorktree()
    for (const folder of ['inside', 'outside']) {
      await mkdir(path.join(repository, folder))
      await writeFile(path.join(repository, folder, 'tracked.txt'), `${folder}\n`)
    }
    await git(repository, ['add', '--all'])
    await git(repository, ['commit', '-m', 'Two folders'])
    await git(repository, ['sparse-checkout', 'init', '--cone', '--sparse-index'])
    await git(repository, ['sparse-checkout', 'set', 'inside'])
    await mkdir(path.join(repository, 'outside'))
    await writeFile(path.join(repository, 'outside', 'new.txt'), 'one\ntwo\n')
    await writeFile(path.join(repository, 'inside', 'new.txt'), 'one\n')

    const counts = await countAllUntrackedLines(repository, ['inside/new.txt', 'outside/new.txt'])
    const status = await getGitStatus(repository).then(repositoryStatus)
    const tree = await getGitDiff(repository)

    expect(counts).toEqual(
      new Map([
        ['inside/new.txt', { additions: 1, deletions: 0 }],
        ['outside/new.txt', { additions: 2, deletions: 0 }],
      ]),
    )
    expect(status.changedFiles.find((file) => file.path === 'outside/new.txt')?.additions).toBe(2)
    if (!tree.ok) throw new Error(tree.message)
    expect(
      tree.files.map(({ path: entry, additions, omitted }) => ({ entry, additions, omitted })),
    ).toEqual([
      { entry: 'inside/new.txt', additions: 1, omitted: undefined },
      { entry: 'outside/new.txt', additions: 2, omitted: undefined },
    ])
  })

  it('reads no tracked file to count the untracked ones', async () => {
    const { repository } = await createRepositoryWithWorktree()
    const calls = path.join(repository, '.git', 'filter-calls')
    await writeFile(path.join(repository, '.gitattributes'), '*.dat filter=record\n')
    for (const name of ['kept.dat', 'edited.dat']) {
      await writeFile(path.join(repository, name), `${name}\n`)
      await utimes(path.join(repository, name), PAST, PAST)
    }
    await git(repository, ['add', '--all'])
    await git(repository, ['commit', '-m', 'Tracked data'])
    await git(repository, ['config', 'filter.record.clean', `echo %f >> '${calls}'; cat`])
    await writeFile(path.join(repository, 'edited.dat'), 'edited\n')
    await writeFile(path.join(repository, 'new.dat'), 'new\n')

    const counts = await countAllUntrackedLines(repository, ['new.dat'])

    expect(counts?.get('new.dat')).toEqual({ additions: 1, deletions: 0 })
    const read = (await readFile(calls, 'utf8')).split('\n').filter(Boolean)
    expect(new Set(read)).toEqual(new Set(['new.dat']))
  })

  it('counts the other files when a failed filter is reported in another language', async () => {
    vi.stubEnv('LC_ALL', 'de_DE.UTF-8')
    const repository = await repositoryWithBrokenFilter()

    const counts = await countAllUntrackedLines(repository, ['asset.bin', 'notes.txt'])
    const diff = await getGitDiff(repository)

    expect(counts?.get('notes.txt')).toEqual({ additions: 2, deletions: 0 })
    if (!diff.ok) throw new Error(diff.message)
    expect(diff.files.find((file) => file.path === 'notes.txt')?.omitted).toBeUndefined()
    expect(diff.files.find((file) => file.path === 'asset.bin')?.omitted).toBe('unreadable')
  })

  /*
   * `LC_ALL=` for English messages also cleared the character set a text converter of an untracked
   * file runs under when `LC_ALL` was its only source: `C`, where a tracked file's had UTF-8.
   */
  it('keeps the Host’s LC_ALL character set for the Git it gives English messages', async () => {
    vi.stubEnv('LC_ALL', 'en_US.UTF-8')
    vi.stubEnv('LC_CTYPE', undefined)
    vi.stubEnv('LANG', undefined)
    const { repository } = await createRepositoryWithWorktree()
    await writeFile(path.join(repository, 'notes.txt'), 'one\n')

    await countAllUntrackedLines(repository, ['notes.txt'])

    expect(stand.scratchEnvs.length).toBeGreaterThan(0)
    for (const env of stand.scratchEnvs) {
      expect(env).toMatchObject({ LC_ALL: '', LC_MESSAGES: 'C', LC_CTYPE: 'en_US.UTF-8' })
    }
  })

  /* `check-attr -z` prints an empty field for `filter=`; dropping it shifted every later triple. */
  it('finds a failed filter’s files after a file whose filter attribute is empty', async () => {
    const { repository } = await createRepositoryWithWorktree()
    await writeFile(path.join(repository, '.gitattributes'), 'a.txt filter=\n*.bin filter=broken\n')

    const files = await filesOfFailedFilter(
      repository,
      "error: external filter 'openwaggle-missing-filter' failed\nfatal: b.bin: clean filter 'broken' failed",
      ['a.txt', 'b.bin', 'c.txt'],
    )

    expect(files).toEqual(new Set(['b.bin']))
  })

  it('leaves out a failed filter’s files on a Git without pathspec attributes in add', async () => {
    stand.refuseAttrMagic = true
    const repository = await repositoryWithBrokenFilter()

    const counts = await countAllUntrackedLines(repository, ['asset.bin', 'notes.txt'])

    expect(counts?.get('notes.txt')).toEqual({ additions: 2, deletions: 0 })
  })

  it('counts nothing, rather than nothing per file, when Git could not add the files', async () => {
    stand.failAddAll = true
    const { repository } = await createRepositoryWithWorktree()
    await writeFile(path.join(repository, 'notes.txt'), 'one\n')

    expect(await countAllUntrackedLines(repository, ['notes.txt'])).toBeNull()
  })

  it('counts nothing when more files would be left out than Git is given', async () => {
    const { repository } = await createRepositoryWithWorktree()
    const names = Array.from({ length: TOO_MANY_UNREADABLE }, (_, index) => `locked${index}.txt`)
    for (const name of names) {
      await writeFile(path.join(repository, name), 'x\n')
      await chmod(path.join(repository, name), 0o000)
    }
    await writeFile(path.join(repository, 'open.txt'), 'open\n')

    try {
      expect(await countAllUntrackedLines(repository, [...names, 'open.txt'])).toBeNull()
    } finally {
      for (const name of names) await chmod(path.join(repository, name), 0o644)
    }
  })
})
