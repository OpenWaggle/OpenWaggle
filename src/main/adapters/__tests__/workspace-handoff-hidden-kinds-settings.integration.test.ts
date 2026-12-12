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
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import { commitThreeKinds, kinds, SCRIPT } from './workspace-handoff-hidden-kinds.test-support'

const EDITED_SCRIPT = 'echo two\n'

/*
 * Two settings under which Git does not read a file's kind from disk. With `core.fileMode` off
 * it takes the executable bit from the index, whatever the file has. With `core.symlinks` off
 * it writes a symbolic link as a plain file that holds the link's text, and reads it back as the
 * link. An edit Git is told not to look at is carried under both, in the form the checkout
 * keeps it in.
 */
describe('a Workspace handoff of an edit Git is told not to look at, where Git does not read kinds from disk', () => {
  let temporaryRoot = ''
  let repository = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await commitThreeKinds(repository)
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function existingCheckout() {
    const target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    return target
  }

  /** Hands off into `target` and back out of it, and answers what it held in between. */
  async function handOffAndRollBack(target: string) {
    const source = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'settings-source',
    })
    const own = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      workspaceId: 'settings-target',
      incoming: source.snapshotRef,
    })
    await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
    const applied = await kinds(target)
    await restoreWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      sourceHead: source.sourceHead,
      appliedSnapshotRef: source.snapshotRef,
      targetSnapshotRef: own.snapshotRef,
    })
    return applied
  }

  describe('with core.fileMode off', () => {
    /** The script has other bytes and the executable bit, and `plain.txt` the bit alone. */
    beforeEach(async () => {
      await git(repository, ['config', 'core.fileMode', 'false'])
      await git(repository, ['update-index', '--assume-unchanged', 'tool.sh', 'plain.txt'])
      await fs.writeFile(path.join(repository, 'tool.sh'), EDITED_SCRIPT)
      await fs.chmod(path.join(repository, 'tool.sh'), 0o755)
      await fs.chmod(path.join(repository, 'plain.txt'), 0o755)
    })

    /** The bytes, under the mode Git stores: the bit on disk is not Git's to read here. */
    const CARRIED = {
      tool: `a plain file: ${EDITED_SCRIPT}`,
      current: 'a link to old.txt',
      plain: 'a plain file: plain\n',
      marks: 'H current\nh plain.txt\nh tool.sh',
      status: '',
    }

    it(
      'brings the bytes of the edit to a new worktree, and leaves the executable bit behind',
      async () => {
        const target = await handOffToNewWorktree({ temporaryRoot, repository })

        expect(await kinds(target)).toEqual(CARRIED)
        expect(await kinds(repository)).toMatchObject({
          tool: `an executable file: ${EDITED_SCRIPT}`,
          plain: 'an executable file: plain\n',
          marks: CARRIED.marks,
          status: '',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'brings them to a checkout that exists, and takes them back',
      async () => {
        const target = await existingCheckout()
        const before = await kinds(target)

        await expect(handOffAndRollBack(target)).resolves.toEqual(CARRIED)

        expect(await kinds(target)).toEqual(before)
        expect(before.tool).toBe(`a plain file: ${SCRIPT}`)
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    // The index says executable, so every checkout writes the bit, and the edit keeps it.
    it(
      'keeps the executable bit Git stores for an edited file',
      async () => {
        await git(repository, ['update-index', '--no-assume-unchanged', 'tool.sh', 'plain.txt'])
        await fs.writeFile(path.join(repository, 'tool.sh'), SCRIPT)
        await git(repository, ['update-index', '--chmod=+x', 'tool.sh'])
        await git(repository, ['commit', '-m', 'the script is executable'])
        await git(repository, ['update-index', '--assume-unchanged', 'tool.sh'])
        await fs.writeFile(path.join(repository, 'tool.sh'), EDITED_SCRIPT)

        const target = await handOffToNewWorktree({ temporaryRoot, repository })

        expect(await kinds(target)).toMatchObject({
          tool: `an executable file: ${EDITED_SCRIPT}`,
          status: '',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })

  describe('with core.symlinks off', () => {
    /** `current` is the plain file Git writes for a link here, and names another file now. */
    beforeEach(async () => {
      await git(repository, ['config', 'core.symlinks', 'false'])
      await fs.rm(path.join(repository, 'current'))
      await git(repository, ['checkout', '--', 'current'])
      expect(await kinds(repository)).toMatchObject({
        current: 'a plain file: old.txt',
        status: '',
      })
      await git(repository, ['update-index', '--assume-unchanged', 'current', 'tool.sh'])
      await fs.writeFile(path.join(repository, 'current'), 'src/e.txt')
      await fs.writeFile(path.join(repository, 'tool.sh'), EDITED_SCRIPT)
    })

    const CARRIED = {
      tool: `a plain file: ${EDITED_SCRIPT}`,
      current: 'a plain file: src/e.txt',
      plain: 'a plain file: plain\n',
      marks: 'h current\nH plain.txt\nh tool.sh',
      status: '',
    }

    it(
      'brings a retargeted link, as the file that stands for it, to a new worktree',
      async () => {
        const target = await handOffToNewWorktree({ temporaryRoot, repository })

        expect(await kinds(target)).toEqual(CARRIED)
        expect(await kinds(repository)).toEqual(CARRIED)
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'brings it to a checkout that exists, and takes it back',
      async () => {
        const target = await existingCheckout()
        const before = await kinds(target)
        expect(before.current).toBe('a plain file: old.txt')

        await expect(handOffAndRollBack(target)).resolves.toEqual(CARRIED)

        expect(await kinds(target)).toEqual(before)
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    /** Puts `current` under a filter of the person's, as an attribute file of their own does. */
    async function filterTheLink(clean: string) {
      await fs.writeFile(
        path.join(repository, '.git', 'info', 'attributes'),
        'current filter=own\n',
      )
      await git(repository, ['config', 'filter.own.clean', clean])
      await git(repository, ['config', 'filter.own.smudge', 'cat'])
    }

    // Through the filter the file reads as the link Git stores. Git writes a link's text through
    // no filter, so what a checkout writes there is another file than the one on disk.
    it(
      'brings a retargeted link whose file reads through a filter as the link Git stores',
      async () => {
        await filterTheLink('sed s,src/e.txt,old.txt,')

        const target = await handOffToNewWorktree({ temporaryRoot, repository })

        expect(await kinds(target)).toEqual(CARRIED)
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    // The other way round: the target's file is the link as Git stores it, and reads otherwise
    // through the filter. It is no edit of the target's own.
    it(
      'takes a target’s link that reads otherwise through a filter for what a checkout wrote',
      async () => {
        await fs.writeFile(path.join(repository, 'current'), 'old.txt')
        const target = await existingCheckout()
        await git(target, ['update-index', '--assume-unchanged', 'current'])
        await filterTheLink('tr a-z A-Z')

        await expect(handOffAndRollBack(target)).resolves.toEqual({
          ...CARRIED,
          current: 'a plain file: old.txt',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    // The same for the file the handoff writes over: it is what a checkout wrote there.
    it(
      'writes a retargeted link over a target’s link that reads otherwise through a filter',
      async () => {
        const target = await existingCheckout()
        await git(target, ['update-index', '--assume-unchanged', 'current'])
        const before = await kinds(target)
        await filterTheLink('tr a-z A-Z')

        await expect(handOffAndRollBack(target)).resolves.toEqual(CARRIED)

        expect(await kinds(target)).toEqual(before)
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    // A link's text is bytes, and need not be text in any encoding.
    it(
      'brings a retargeted link byte for byte',
      async () => {
        const bytes = Buffer.from([0x73, 0x72, 0x63, 0x2f, 0xff, 0xfe, 0x00, 0x80])
        await fs.writeFile(path.join(repository, 'current'), bytes)

        const target = await handOffToNewWorktree({ temporaryRoot, repository })

        await expect(fs.readFile(path.join(target, 'current'))).resolves.toEqual(bytes)
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    // The link's own file is untouched: only the other edit travels.
    it(
      'leaves a marked link nobody retargeted as the file that stands for it',
      async () => {
        await fs.writeFile(path.join(repository, 'current'), 'old.txt')

        const target = await handOffToNewWorktree({ temporaryRoot, repository })

        expect(await kinds(target)).toEqual({ ...CARRIED, current: 'a plain file: old.txt' })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })
})
