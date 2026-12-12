import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { captureNewWorkspaceSeed } from '../git/session-workspace-handoff-preparation'
import { runGit } from '../git/run-git'
import {
  captureWorkspaceHandoffSeed,
  releaseWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
  openWaggleRefs,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
} from './workspace-handoff-git.test-support'

/*
 * A handoff snapshot holds a submodule's commit, not its files. What a submodule has beyond the
 * commit HEAD names (another commit, edits inside) is captured as a snapshot of its own, kept
 * alive by a ref in the submodule's repository until the handoff's snapshot is released.
 */
describe('a Workspace handoff capture with submodules', () => {
  let temporaryRoot = ''
  let repository = ''
  const at = (...names: string[]) => path.join(repository, ...names)

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  function capture(workspaceId = 'capture') {
    return captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId,
    })
  }

  it(
    'snapshots a submodule with edits inside in its own repository and leaves its checkout alone',
    async () => {
      const { folder } = await addSubmodule({ temporaryRoot, repository })
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
      await fs.writeFile(path.join(folder, 'staged.txt'), 'staged\n')
      await git(folder, ['add', 'staged.txt'])
      await fs.writeFile(path.join(folder, 'untracked.txt'), 'untracked\n')
      const stateOf = async () => ({
        head: await git(folder, ['rev-parse', 'HEAD']),
        branch: await git(folder, ['symbolic-ref', 'HEAD']),
        status: await git(folder, ['status', '--porcelain']),
      })
      const before = await stateOf()

      const seed = await capture()

      const kept = await openWaggleRefs(folder)
      expect(kept.split('\n')).toHaveLength(1)
      // The snapshot sits on the submodule's HEAD and holds its files, the untracked one too.
      await expect(git(folder, ['rev-parse', `${kept}^^`])).resolves.toBe(before.head)
      await expect(git(folder, ['ls-tree', '--name-only', kept])).resolves.toBe(
        ['lib.txt', 'staged.txt', 'untracked.txt'].join('\n'),
      )
      await expect(stateOf()).resolves.toEqual(before)

      await releaseWorkspaceHandoffSeed(repository, seed.snapshotRef)
      await expect(openWaggleRefs(folder)).resolves.toBe('')
      await expect(openWaggleRefs(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each([
    [
      'a new commit staged in the project',
      1,
      async (folder: string) => {
        await commitInSubmodule(folder, 'two\n')
        await git(repository, ['add', 'lib'])
      },
    ],
    [
      'a new commit that is not staged',
      1,
      async (folder: string) => {
        await commitInSubmodule(folder, 'two\n')
      },
    ],
    [
      'no change at all',
      0,
      async () => {
        await fs.writeFile(at('src', 'e.txt'), 'two\n')
      },
    ],
  ])(
    'keeps a snapshot of a submodule with %s: %i',
    async (_state, kept, change) => {
      const { folder } = await addSubmodule({ temporaryRoot, repository })
      await change(folder)

      const seed = await capture()

      const refs = await openWaggleRefs(folder)
      expect(refs === '' ? 0 : refs.split('\n').length).toBe(kept)
      await releaseWorkspaceHandoffSeed(repository, seed.snapshotRef)
      await expect(openWaggleRefs(folder)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'snapshots a submodule that was added and staged, and releases it with the handoff',
    async () => {
      const library = path.join(temporaryRoot, 'library')
      await git(temporaryRoot, ['init', '-b', 'main', library])
      await git(library, [
        '-c',
        'user.name=T',
        '-c',
        'user.email=t@t',
        'commit',
        '--allow-empty',
        '-m',
        'one',
      ])
      await stageSubmodule(repository, library, 'lib')

      const seed = await capture()

      expect((await openWaggleRefs(at('lib'))).split('\n')).toHaveLength(1)
      await releaseWorkspaceHandoffSeed(repository, seed.snapshotRef)
      await expect(openWaggleRefs(at('lib'))).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The second submodule's index holds a merge conflict, which no tree can be written from.
  it(
    'leaves no ref behind when the capture fails after a submodule was snapshotted',
    async () => {
      const first = await addSubmodule({ temporaryRoot, repository }, 'first')
      const second = await addSubmodule({ temporaryRoot, repository }, 'second')
      await fs.writeFile(path.join(first.folder, 'lib.txt'), 'edited\n')
      const blob = await git(second.folder, ['rev-parse', 'HEAD:lib.txt'])
      const conflict = await runGit(second.folder, ['update-index', '--index-info'], {
        input: `100644 ${blob} 1\tlib.txt\n100644 ${blob} 2\tlib.txt\n`,
      })
      expect(conflict.code).toBe(0)

      await expect(capture()).rejects.toThrow('Writing Workspace index snapshot failed')

      await expect(openWaggleRefs(first.folder)).resolves.toBe('')
      await expect(openWaggleRefs(second.folder)).resolves.toBe('')
      await expect(openWaggleRefs(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A snapshot ref must not stay because the record in its commit cannot be read.
  it(
    'releases a snapshot whose record of its submodules cannot be read',
    async () => {
      const odd = await gitAsTester(repository, [
        ...['commit-tree', '-p', 'HEAD', '-m', 'openwaggle-workspace-handoff-worktree'],
        ...['-m', 'not a record', 'HEAD^{tree}'],
      ])
      const snapshotRef = 'refs/openwaggle/workspace-handoffs/odd'
      await git(repository, ['update-ref', snapshotRef, odd])

      await releaseWorkspaceHandoffSeed(repository, snapshotRef)

      await expect(openWaggleRefs(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A handoff to a new worktree is abandoned when its base is not the source's HEAD.
  it(
    'leaves no ref behind when a captured handoff is abandoned',
    async () => {
      const { folder } = await addSubmodule({ temporaryRoot, repository })
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
      await git(repository, ['branch', 'elsewhere', 'HEAD~1'])

      await expect(
        captureNewWorkspaceSeed({
          projectPath: repository,
          workingPath: repository,
          workspaceId: 'abandoned',
          requestedBaseRef: 'elsewhere',
        }),
      ).rejects.toMatchObject({ code: 'workspace_base_ref_mismatch' })

      await expect(openWaggleRefs(folder)).resolves.toBe('')
      await expect(openWaggleRefs(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
