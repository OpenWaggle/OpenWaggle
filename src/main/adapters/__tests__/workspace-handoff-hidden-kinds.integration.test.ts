import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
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
  git,
  handOffToNewWorktree,
  openWaggleRefs,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
} from './workspace-handoff-git.test-support'
import {
  changeKindsWhereGitDoesNotLook,
  commitThreeKinds,
  kinds,
  SCRIPT,
} from './workspace-handoff-hidden-kinds.test-support'

const ODD_NAME = 'odd\nname.txt'

/*
 * A handoff carried an edit Git is told not to look at only when it was other bytes in a regular
 * file. A symbolic link pointed somewhere else under the flag, a file made executable, a link put
 * where a file was: each stayed behind in the source without a word, and a file with a line
 * break in its name was skipped. They are carried now, and the one that cannot be is refused by
 * name before anything is written.
 */
describe('a Workspace handoff of a link or a mode changed where Git is told not to look', () => {
  let temporaryRoot = ''
  let repository = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await commitThreeKinds(repository)
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  function capture(workingPath: string, workspaceId: string) {
    return captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })
  }

  async function existingCheckout() {
    const target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    return target
  }

  it(
    'brings a retargeted link, an executable bit and a link where a file was into a new worktree',
    async () => {
      await changeKindsWhereGitDoesNotLook(repository)

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      const carried = await kinds(target)
      expect(carried).toEqual(await kinds(repository))
      expect(carried).toEqual({
        tool: `an executable file: ${SCRIPT}`,
        current: 'a link to src/e.txt',
        plain: 'a link to tool.sh',
        marks: 'h current\nh plain.txt\nh tool.sh',
        status: '',
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The other way round: a file where the link was, and the executable bit taken away again.
  it(
    'brings a file where a link was, and other bytes under another mode',
    async () => {
      await fs.chmod(path.join(repository, 'tool.sh'), 0o755)
      await git(repository, ['commit', '--all', '-m', 'the script is executable'])
      await git(repository, ['update-index', '--skip-worktree', 'tool.sh', 'current'])
      await fs.chmod(path.join(repository, 'tool.sh'), 0o644)
      await fs.writeFile(path.join(repository, 'tool.sh'), 'echo two\n')
      await fs.rm(path.join(repository, 'current'))
      await fs.writeFile(path.join(repository, 'current'), 'not a link any more\n')

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      const carried = await kinds(target)
      expect(carried).toEqual(await kinds(repository))
      expect(carried).toMatchObject({
        tool: 'a plain file: echo two\n',
        current: 'a plain file: not a link any more\n',
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each([
    [
      'rolled back',
      async (target: string, source: { sourceHead: string; snapshotRef: string }, own: string) => {
        await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
        expect(await kinds(target)).toEqual(await kinds(repository))
        await restoreWorkspaceHandoffSeed({
          projectPath: repository,
          workingPath: target,
          sourceHead: source.sourceHead,
          appliedSnapshotRef: source.snapshotRef,
          targetSnapshotRef: own,
        })
      },
    ],
    [
      // The mismatch is an ignore rule added after the capture, as in the refused-apply cases.
      'refused after it wrote them',
      async (target: string, source: { sourceHead: string; snapshotRef: string }) => {
        await fs.writeFile(path.join(repository, '.git', 'info', 'exclude'), 'private.txt\n')
        await expect(
          applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
        ).rejects.toThrow('Target Workspace did not match the handoff snapshot after apply.')
      },
    ],
  ])(
    'makes each path what an existing checkout had there when the handoff is %s',
    async (_how, takeBack) => {
      await changeKindsWhereGitDoesNotLook(repository)
      await fs.writeFile(path.join(repository, 'private.txt'), 'private\n')
      const target = await existingCheckout()
      const before = await kinds(target)
      const source = await capture(repository, 'kinds-source')
      const own = await capture(target, 'kinds-target')

      await takeBack(target, source, own.snapshotRef)

      expect(await kinds(target)).toEqual(before)
      expect(before).toMatchObject({
        tool: `a plain file: ${SCRIPT}`,
        current: 'a link to old.txt',
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses, before it writes the target, a link the target retargeted under the same flag',
    async () => {
      await changeKindsWhereGitDoesNotLook(repository)
      await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
      const target = await existingCheckout()
      await git(target, ['update-index', '--assume-unchanged', 'current'])
      await fs.rm(path.join(target, 'current'))
      await fs.symlink('plain.txt', path.join(target, 'current'))
      const before = await kinds(target)
      const source = await capture(repository, 'kinds-source')

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(
        `File current has changes in the target Workspace (${await workspaceFolderName(target)}) that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff brings other changes to it. Commit or discard the ones there first.`,
      )

      expect(await kinds(target)).toEqual(before)
      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe('moved\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  describe('a file with a line break in its name', () => {
    beforeEach(async () => {
      await fs.writeFile(path.join(repository, ODD_NAME), 'committed\n')
      await git(repository, ['add', '.'])
      await git(repository, ['commit', '-m', 'a file with a line break in its name'])
      await git(repository, ['update-index', '--assume-unchanged', ODD_NAME])
    })

    it(
      'is refused by name, before anything is written, when it has an edit under the flag',
      async () => {
        await fs.writeFile(path.join(repository, ODD_NAME), 'edited\n')
        await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')

        await expect(capture(repository, 'kinds-source')).rejects.toThrow(
          `File "odd\\nname.txt" in the source Workspace (the current checkout) has changes that Git is told not to look at (assume-unchanged or skip-worktree), and its name holds a line break, which a handoff cannot carry. Rename the file, or commit or discard its changes, then hand off again.`,
        )

        await expect(openWaggleRefs(repository)).resolves.toBe('')
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'does not stop a handoff while it holds what Git stores for it',
      async () => {
        await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')

        const target = await handOffToNewWorktree({ temporaryRoot, repository })

        await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe('edited\n')
        await expect(fs.readFile(path.join(target, ODD_NAME), 'utf8')).resolves.toBe('committed\n')
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })

  it(
    'brings them inside a submodule too',
    async () => {
      const library = path.join(temporaryRoot, 'lib-origin')
      await git(temporaryRoot, ['init', '-b', 'main', library])
      await fs.mkdir(path.join(library, 'src'))
      await fs.writeFile(path.join(library, 'src', 'e.txt'), 'one\n')
      await fs.writeFile(path.join(library, 'old.txt'), 'moved\n')
      await commitThreeKinds(library)
      await stageSubmodule(repository, library, 'lib')
      await git(repository, ['commit', '-m', 'add the lib submodule'])
      await changeKindsWhereGitDoesNotLook(path.join(repository, 'lib'))

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      const carried = await kinds(path.join(target, 'lib'))
      expect(carried).toEqual(await kinds(path.join(repository, 'lib')))
      expect(carried).toMatchObject({
        tool: `an executable file: ${SCRIPT}`,
        current: 'a link to src/e.txt',
        plain: 'a link to tool.sh',
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
