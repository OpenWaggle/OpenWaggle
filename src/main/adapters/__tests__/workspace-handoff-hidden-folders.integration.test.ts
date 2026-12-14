import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  filesUnder,
  git,
  gitAsTester,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
  statusOf,
} from './workspace-handoff-git.test-support'

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
const FLAGS = ['--assume-unchanged', '--skip-worktree']
const KINDS = ['a folder where the file was', 'a file where its folder was'] as const
const CASES = KINDS.flatMap((kind) => FLAGS.map((flag) => [kind, flag] as const))
const WORK = 'the work of a person\n'

/** Every file and folder of a checkout outside its `.git`, with what each file holds. */
async function filesOf(checkout: string) {
  const names = (await filesUnder(checkout)).filter(
    (name) => name !== '.git' && !name.startsWith(`.git${path.sep}`),
  )
  const entries = await Promise.all(
    names.map(async (name) => {
      const found = await fs.lstat(path.join(checkout, name))
      if (found.isDirectory()) return [name, 'a folder'] as const
      return [name, await fs.readFile(path.join(checkout, name), 'utf8')] as const
    }),
  )
  // The submodule's files are read on their own.
  return Object.fromEntries(entries.filter(([name]) => name !== 'lib' && !name.startsWith('lib/')))
}

/** A checkout as a person and as Git read it: its files, its status and its index's marks. */
async function shapeOf(checkout: string) {
  return {
    files: await filesOf(checkout),
    status: await statusOf(checkout),
    marks: await git(checkout, ['ls-files', '-v']),
  }
}

/**
 * Marks a file of `checkout` with `flag`, then puts a folder with a new file where `old.txt`
 * was, or a new file where the folder of `src/e.txt` was. Git still lists the marked file.
 */
async function changeKind(checkout: string, kind: (typeof KINDS)[number], flag: string) {
  if (kind === 'a folder where the file was') {
    await git(checkout, ['update-index', flag, 'old.txt'])
    await fs.rm(path.join(checkout, 'old.txt'))
    await fs.mkdir(path.join(checkout, 'old.txt'))
    await fs.writeFile(path.join(checkout, 'old.txt', 'inside.txt'), WORK)
    return
  }
  await git(checkout, ['update-index', flag, 'src/e.txt'])
  await fs.rm(path.join(checkout, 'src'), { recursive: true })
  await fs.writeFile(path.join(checkout, 'src'), WORK)
}

/*
 * A file Git is told not to look at (assume-unchanged, skip-worktree) whose path changed kind: a
 * folder is where the file was, or a file is where its folder was. The index still lists the
 * file under its mark. What the person put there is new to Git, so it shows as untracked, and a
 * handoff carries it as it carries any new file, with the mark: the target reads as the source.
 */
describe('a Workspace handoff of a marked file whose path is a folder now, or whose folder is a file', () => {
  let temporaryRoot = ''
  let repository = ''

  /** The project and its submodule `lib` each hold `old.txt` and `src/e.txt`. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    const library = path.join(temporaryRoot, 'lib-origin')
    await git(temporaryRoot, ['init', '-b', 'main', library])
    await fs.mkdir(path.join(library, 'src'))
    await fs.writeFile(path.join(library, 'src', 'e.txt'), 'one\n')
    await fs.writeFile(path.join(library, 'old.txt'), 'moved\n')
    await git(library, ['add', '.'])
    await gitAsTester(library, ['commit', '-m', 'two files'])
    await stageSubmodule(repository, library, 'lib')
    await git(repository, ['commit', '-m', 'add the lib submodule'])
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Another checkout of the repository at its HEAD, with the submodule checked out. */
  async function existingCheckout() {
    const target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await git(target, [...FROM_A_FOLDER, 'submodule', 'update', '--init'])
    return target
  }

  /** Hands off into `target` and back out of it, and answers what it held in between. */
  async function handOffAndRollBack(target: string, within: string) {
    const source = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'folders-source',
    })
    const own = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      workspaceId: 'folders-target',
      incoming: source.snapshotRef,
    })
    await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
    const applied = await shapeOf(path.join(target, within))
    await restoreWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      sourceHead: source.sourceHead,
      appliedSnapshotRef: source.snapshotRef,
      targetSnapshotRef: own.snapshotRef,
    })
    return applied
  }

  describe.each([
    ['the project', ''],
    ['a submodule', 'lib'],
  ])('in %s', (_where, within) => {
    it.each(CASES)(
      'brings %s, under %s, to a new worktree',
      async (kind, flag) => {
        await changeKind(path.join(repository, within), kind, flag)
        const source = await shapeOf(path.join(repository, within))
        expect(source.status).toMatch(/^\?\? /u)

        const target = await handOffToNewWorktree({ temporaryRoot, repository })

        await expect(shapeOf(path.join(target, within))).resolves.toEqual(source)
        await expect(shapeOf(path.join(repository, within))).resolves.toEqual(source)
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it.each(CASES)(
      'brings %s, under %s, to a checkout that exists, and takes it back',
      async (kind, flag) => {
        const target = await existingCheckout()
        const before = await shapeOf(path.join(target, within))
        await changeKind(path.join(repository, within), kind, flag)
        const source = await shapeOf(path.join(repository, within))

        await expect(handOffAndRollBack(target, within)).resolves.toEqual(source)

        await expect(shapeOf(path.join(target, within))).resolves.toEqual(before)
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })

  // Nothing there is new to Git: an empty folder, or one that holds only what an ignore rule
  // matches, which a handoff leaves where it is. The target has the file as Git stores it, as
  // for a marked file that is not on disk.
  it.each(FLAGS)(
    'checks the file out as committed when the folder in its place holds nothing to carry (%s)',
    async (flag) => {
      await git(repository, ['update-index', flag, 'old.txt'])
      await fs.rm(path.join(repository, 'old.txt'))
      await fs.mkdir(path.join(repository, 'old.txt'))
      await fs.writeFile(path.join(repository, '.git', 'info', 'exclude'), '*.ignored\n')
      await fs.writeFile(path.join(repository, 'old.txt', 'inside.ignored'), WORK)
      await fs.writeFile(path.join(repository, 'new.txt'), 'new\n')

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe('moved\n')
      await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
      await expect(git(target, ['ls-files', '-v'])).resolves.toBe(
        await git(repository, ['ls-files', '-v']),
      )
      await expect(
        fs.readFile(path.join(repository, 'old.txt', 'inside.ignored'), 'utf8'),
      ).resolves.toBe(WORK)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
