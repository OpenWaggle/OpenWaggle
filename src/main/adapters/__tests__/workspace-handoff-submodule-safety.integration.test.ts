import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { createGitWorktree } from '../git/worktree'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

/*
 * What carrying a submodule must not do: run something the person or the project configured for
 * it, or go to the network for what the source's repository on disk does not have.
 */
describe('what a Workspace handoff that carries a submodule does not run or download', () => {
  let temporaryRoot = ''
  let repository = ''
  let library = ''
  let folder = ''
  const at = (...names: string[]) => path.join(repository, ...names)

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ library, folder } = await addSubmodule({ temporaryRoot, repository }))
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /*
   * Nothing the person configured for the submodule runs: not `submodule.<name>.update` in the
   * repository's configuration, and not a `post-checkout` hook of the submodule's repository in
   * the target. Its origin is copied as text and never fetched from.
   *
   * The command is set where Git takes one. Git allows none in `.gitmodules`, and Git 2.56 stops
   * `git add` over one there (`fatal: invalid value for 'submodule.lib.update'`), which is the
   * person's own Git refusing the repository, before any handoff.
   */
  it(
    'runs no command from the submodule configuration or a post-checkout hook',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      // The test's own setup may clone from a folder.
      await git(target, ['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init'])
      const ran = path.join(temporaryRoot, 'ran')
      const command = `!touch ${ran}`
      await git(repository, ['config', 'submodule.lib.update', command])
      const hooks = path.join(
        await git(path.join(target, 'lib'), ['rev-parse', '--absolute-git-dir']),
        'hooks',
      )
      await fs.mkdir(hooks, { recursive: true })
      await fs.writeFile(path.join(hooks, 'post-checkout'), `#!/bin/sh\ntouch ${ran}\n`, {
        mode: 0o755,
      })
      const origin = `--upload-pack=touch ${ran}`
      await git(folder, ['config', '--', 'remote.origin.url', origin])
      await commitInSubmodule(folder, 'two\n')
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')

      const seed = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'to-existing',
      })
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...seed })
      const fresh = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(fs.stat(ran)).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(fs.readFile(path.join(target, 'lib', 'lib.txt'), 'utf8')).resolves.toBe(
        'edited\n',
      )
      await expect(git(path.join(fresh, 'lib'), ['config', 'remote.origin.url'])).resolves.toBe(
        origin,
      )
      // The hook is a real one: Git's own checkout runs it.
      await git(path.join(target, 'lib'), ['checkout', '--quiet', '--detach'])
      await expect(fs.stat(ran)).resolves.toBeDefined()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * A partial clone lacks objects, which Git would download when something reads them. The fetch
   * from the source's repository reads them all, and it may not go to the network: the handoff is
   * refused instead, although the remote that has them is right there.
   */
  it(
    'refuses a submodule whose repository lacks objects instead of downloading them',
    async () => {
      await fs.writeFile(path.join(library, 'lib.txt'), 'upstream\n')
      await gitAsTester(library, ['commit', '--all', '-m', 'upstream'])
      await git(library, ['config', 'uploadpack.allowFilter', 'true'])
      const partial = at('partial')
      await git(repository, [
        ...['-c', 'protocol.file.allow=always', 'clone', '--quiet', '--filter=blob:none'],
        ...[`file://${library}`, partial],
      ])
      await git(repository, ['add', 'partial'])
      await git(repository, ['commit', '--quiet', '-m', 'add a partial clone as a submodule'])
      await fs.writeFile(path.join(partial, 'lib.txt'), 'edited\n')
      const seed = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'partial',
      })
      const target = path.join(temporaryRoot, 'partial-target')
      await createGitWorktree(repository, {
        path: target,
        branch: 'ow/partial',
        baseRef: seed.sourceHead,
      })

      const refusal = await applyWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        ...seed,
      }).catch((error: unknown) => String(error))

      expect(refusal).toContain('Fetching the snapshot of submodule partial failed')
      expect(refusal).not.toContain('could not be put back')
      await expect(fs.readdir(path.join(target, 'partial'))).resolves.toEqual([])
      await expect(git(target, ['status', '--porcelain'])).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
