import { describe, expect, it } from 'vitest'
import { runBoundedGitMutation } from '../git-mutation-bounds'
import { createStackedActionDeps } from '../stacked-action-run'
import { runStackedGitAction } from '../stacked-action-service'
import {
  commit,
  isAlive,
  pidFile,
  readPid,
  repositoryWithHooks,
  waitingHook,
} from './git-hook-processes.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
/** Long enough for Git to reach the hook on a loaded machine, far below the hook's own run. */
const SHORT_LIMIT_MS = 4_000
const SHORT_GRACE_MS = 2_000

/** A repository whose pre-commit hook starts a long-lived child and waits for it. */
function repositoryWithHookChild() {
  return repositoryWithHooks({ 'pre-commit': waitingHook() })
}

async function hookProcesses(repository: string) {
  return {
    hook: await readPid(pidFile(repository, 'hook')),
    child: await readPid(pidFile(repository, 'hook-child')),
  }
}

/*
 * A Git child that passes its bound is stopped (ADR 0079). A hook runs as Git's child and may start
 * children of its own; they must end too, or a hook that waits forever outlives the Git it ran for
 * and keeps the machine busy. They must be gone by the time the mutation answers, since the
 * repository's lock is released then. These cases run real Git with a real hook; Windows ends the
 * tree with `taskkill /T /F`, which these cases do not cover.
 */
describe.skipIf(process.platform === 'win32')('a bounded Git child and its hook', () => {
  it(
    'ends the hook and its child when the child limit passes',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithHookChild()
      const outcome = runBoundedGitMutation(SHORT_LIMIT_MS, () => commit(repository))
      const pids = await hookProcesses(repository)

      expect((await outcome).stopped).toBe('limit')
      expect(isAlive(pids.hook)).toBe(false)
      expect(isAlive(pids.child)).toBe(false)
    },
  )

  it(
    'ends the hook and its child a grace after the Host starts draining',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithHookChild()
      const outcome = runBoundedGitMutation(60_000, () => commit(repository), {
        isDraining: () => true,
        graceMs: SHORT_GRACE_MS,
      })
      const pids = await hookProcesses(repository)

      expect((await outcome).stopped).toBe('host-stopping')
      expect(isAlive(pids.hook)).toBe(false)
      expect(isAlive(pids.child)).toBe(false)
    },
  )

  it(
    'ends the hook and its child of a cancelled stacked action at its limit',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithHookChild()
      let cancelled = false
      const outcome = runBoundedGitMutation(SHORT_LIMIT_MS, () =>
        runStackedGitAction(
          createStackedActionDeps(),
          repository,
          { action: 'commit', commitMessage: 'Never lands', paths: ['seed.txt'] },
          () => undefined,
          () => cancelled,
        ),
      )
      const pids = await hookProcesses(repository)
      // A cancel is checked between steps; the commit's hook is already running.
      cancelled = true

      const { value, stopped } = await outcome
      expect(stopped).toBe('limit')
      expect(value.ok).toBe(false)
      expect(isAlive(pids.hook)).toBe(false)
      expect(isAlive(pids.child)).toBe(false)
    },
  )
})
