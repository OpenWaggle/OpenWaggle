import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { applyWorktreeDelta } from '../git/workspace-handoff-worktree-delta'
import {
  createHandoffRepository,
  git,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

/*
 * With core.symlinks=false a checkout holds each symbolic link as a plain file with the link's
 * text. git apply refused the patch of one with "error: link: wrong type".
 */
describe('a Workspace handoff where core.symlinks is false', () => {
  let temporaryRoot = ''
  let repository = ''
  const at = (...names: string[]) => path.join(repository, ...names)

  /** Commits `link` and `gone/link` as symbolic links, then turns core.symlinks off. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await fs.mkdir(at('gone'))
    await fs.symlink('old.txt', at('link'))
    await fs.symlink('../old.txt', at('gone', 'link'))
    await fs.symlink('old.txt', at('becomes-a-file'))
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'links'])
    await git(repository, ['config', 'core.symlinks', 'false'])
    for (const name of ['link', path.join('gone', 'link'), 'becomes-a-file']) {
      const text = await fs.readlink(at(name))
      await fs.rm(at(name))
      await fs.writeFile(at(name), text)
    }
    await expect(statusOf(repository)).resolves.toBe('')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** A link retargeted, one removed, one made a file, a file made a link, and a new link. */
  async function changeTheLinks() {
    await fs.writeFile(at('link'), 'src/e.txt')
    await git(repository, ['rm', '-q', 'gone/link'])
    await git(repository, ['rm', '-q', '--cached', 'becomes-a-file'])
    await fs.writeFile(at('becomes-a-file'), 'now a file\n')
    await fs.writeFile(at('new-link'), 'src/e.txt')
    const text = await git(repository, ['hash-object', '-w', 'new-link'])
    await git(repository, ['update-index', '--add', '--cacheinfo', `120000,${text},new-link`])
  }

  async function expectTheLinks(workingPath: string) {
    const read = (name: string) => fs.readFile(path.join(workingPath, name), 'utf8')
    await expect(read('link')).resolves.toBe('src/e.txt')
    await expect(read('new-link')).resolves.toBe('src/e.txt')
    await expect(read('becomes-a-file')).resolves.toBe('now a file\n')
    await expect(fs.access(path.join(workingPath, 'gone'))).rejects.toThrow()
    await expect(statusOf(workingPath)).resolves.toBe(await statusOf(repository))
  }

  it(
    'carries changed, removed and new links as the plain files the checkout holds',
    async () => {
      await changeTheLinks()

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expectTheLinks(target)
      await expect(git(target, ['ls-files', '-s', 'link', 'new-link'])).resolves.toMatch(
        /^120000 \S+ 0\tlink\n120000 \S+ 0\tnew-link$/u,
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'puts the links back when the handoff is rolled back',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await changeTheLinks()
      const capture = (workingPath: string, workspaceId: string) =>
        captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })
      const source = await capture(repository, 'links-source')
      const before = await capture(target, 'links-target')
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      await expectTheLinks(target)

      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: before.snapshotRef,
      })

      const read = (name: string) => fs.readFile(path.join(target, name), 'utf8')
      await expect(read('link')).resolves.toBe('old.txt')
      await expect(read('gone/link')).resolves.toBe('../old.txt')
      await expect(read('becomes-a-file')).resolves.toBe('old.txt')
      await expect(fs.access(path.join(target, 'new-link'))).rejects.toThrow()
      await expect(statusOf(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The apply refuses a dirty target first. Should a link change between that check and the
  // patch, this refuses it as git apply refuses any other file that is not what the patch starts
  // from.
  it(
    'refuses, with nothing written, a link the target holds with other text',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await changeTheLinks()
      const source = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'links-source',
      })
      await fs.writeFile(path.join(target, 'link'), 'elsewhere')

      await expect(
        applyWorktreeDelta({
          projectPath: repository,
          workingPath: target,
          from: source.sourceHead,
          to: source.snapshotRef,
          operation: 'Workspace handoff worktree patch',
        }),
      ).rejects.toThrow('link: patch does not apply')

      await expect(statusOf(target)).resolves.toBe('M link')
      await expect(fs.readFile(path.join(target, 'becomes-a-file'), 'utf8')).resolves.toBe(
        'old.txt',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
