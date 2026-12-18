import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { namedWorkspace } from '../git/workspace-handoff-submodule-refusal'
import { handOffIntoExistingWorkspace } from './session-workspace-handoff-existing.test-support'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

const warned = vi.hoisted(() => {
  const lines: { namespace: string; message: string; data: unknown }[] = []
  return { lines }
})

vi.mock('../../logger', () => ({
  createLogger: (namespace: string) => ({
    debug: () => undefined,
    info: () => undefined,
    error: () => undefined,
    warn: (message: string, data: unknown) => warned.lines.push({ namespace, message, data }),
  }),
}))

/*
 * A refused handoff is answered to the client that asked, and the Host keeps a line of it too,
 * so a refusal can be found afterwards without the client. Only a refusal over a submodule was
 * logged: one over the target's own state, such as an edit Git is told not to look at, left no
 * line in the Host's log.
 */
describe('the Session Host’s log of a refused Workspace handoff', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''

  beforeEach(async () => {
    const created = await createHandoffRepository()
    temporaryRoot = await fs.realpath(created.temporaryRoot)
    repository = path.join(temporaryRoot, path.basename(created.repository))
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'edited\n')
    warned.lines.length = 0
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const refusalsLogged = () =>
    warned.lines.filter((line) => line.namespace === 'session-workspace-handoff')

  it(
    'has a warning for a target’s own edit that Git is told not to look at',
    async () => {
      await git(target, ['update-index', '--assume-unchanged', 'old.txt'])
      await fs.writeFile(path.join(target, 'old.txt'), 'the target’s own, and longer\n')
      const message = `File old.txt has changes in ${await namedWorkspace('target', target)} that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff does not bring them. Commit or discard them there first.`

      const { outcome } = await handOffIntoExistingWorkspace({ temporaryRoot, repository, target })

      expect(outcome).toMatchObject({ effect: 'rejected', message })
      expect(refusalsLogged()).toEqual([
        {
          namespace: 'session-workspace-handoff',
          message: 'Workspace handoff refused',
          data: { code: 'workspace_target_transfer_failed', message },
        },
      ])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'has a warning for a target with changes of its own',
    async () => {
      await fs.writeFile(path.join(target, 'src', 'e.txt'), 'theirs\n')

      await handOffIntoExistingWorkspace({ temporaryRoot, repository, target })

      expect(refusalsLogged()).toEqual([
        {
          namespace: 'session-workspace-handoff',
          message: 'Workspace handoff refused',
          data: {
            code: 'workspace_target_transfer_failed',
            message:
              'The target Workspace (the worktree of branch existing) has changes of its own. Commit or discard them there first.',
          },
        },
      ])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'has none for a handoff that goes through',
    async () => {
      const { outcome } = await handOffIntoExistingWorkspace({ temporaryRoot, repository, target })

      expect(outcome).toMatchObject({ effect: 'session-handed-off' })
      expect(refusalsLogged()).toEqual([])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
