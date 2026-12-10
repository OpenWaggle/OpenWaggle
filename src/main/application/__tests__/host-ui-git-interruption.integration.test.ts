import { chmod, readFile, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getCachedGitStatus } from '../../services/git-status-cache'
import { createRepositoryWithWorktree, git } from '../../services/git/__tests__/commit.test-harness'
import { abortWhen, sendGitRequest } from './host-ui-git-interruption.test-support'

/** Real Git and a hook that sleeps, which the parallel integration tier slows. */
const REAL_GIT_TEST_TIMEOUT_MS = 60_000
const LONG_TTL_MS = 60 * 60 * 1000

/** A hook that logs its start, then pauses so the test can close the connection mid-mutation. */
async function installSlowHook(repository: string, hook: string) {
  const log = path.join(repository, '.git', `${hook}.log`)
  const file = path.join(repository, '.git', 'hooks', hook)
  await writeFile(file, `#!/bin/sh\necho started >> "${log}"\nsleep 1\n`)
  await chmod(file, 0o755)
  return async () => {
    while (!(await readFile(log, 'utf8').catch(() => '')).includes('started')) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
}

async function repositoryWithCachedStatus() {
  const repository = await realpath((await createRepositoryWithWorktree()).repository)
  await writeFile(path.join(repository, 'seed.txt'), 'changed\n')
  await sendGitRequest('git:status', [repository])
  expect(getCachedGitStatus(repository, LONG_TTL_MS)).not.toBeNull()
  return repository
}

async function subject(repository: string) {
  return (await git(repository, ['log', '-1', '--pretty=%s'])).trim()
}

/*
 * The Host races each Host UI request against its connection, which aborts when the desktop app
 * quits or dies (ADR 0079). A Git mutation must then still finish its later steps: release the
 * lock, drop the caches over the tree, and leave nothing half done. Each case closes the
 * connection while Git is in the middle of the mutation.
 */
describe('Git mutations when the desktop app goes away mid-request', () => {
  it(
    'finishes a commit and drops the cached status',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithCachedStatus()
      const hookStarted = await installSlowHook(repository, 'pre-commit')

      const outcome = await abortWhen(
        'git:commit',
        [repository, { message: 'Survives the closed app', amend: false, paths: ['seed.txt'] }],
        hookStarted,
      )

      expect(outcome.settled).toBe('aborted')
      expect(await subject(repository)).toBe('Survives the closed app')
      expect(getCachedGitStatus(repository, LONG_TTL_MS)).toBeNull()
      // The lock was released: the next mutation runs.
      await expect(sendGitRequest('git:working-tree:stage-all', [repository])).resolves.toEqual(
        expect.objectContaining({ response: expect.anything() }),
      )
    },
  )

  it(
    'finishes a branch checkout and drops the cached status',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithCachedStatus()
      await git(repository, ['branch', 'other'])
      const hookStarted = await installSlowHook(repository, 'post-checkout')

      const outcome = await abortWhen(
        'git:branches:checkout',
        [repository, { name: 'other' }],
        hookStarted,
      )

      expect(outcome.settled).toBe('aborted')
      expect((await git(repository, ['branch', '--show-current'])).trim()).toBe('other')
      expect(getCachedGitStatus(repository, LONG_TTL_MS)).toBeNull()
    },
  )

  it(
    'finishes a confirmed stacked action and drops the cached status',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithCachedStatus()
      await git(repository, ['switch', '-c', 'feature/x'])
      await sendGitRequest('git:status', [repository])
      const options = {
        action: 'commit',
        commitMessage: 'Stacked survives',
        paths: ['seed.txt'],
        operationId: 'host-op-closed-app',
      }
      const planned = await sendGitRequest('git:stacked-action:plan', [repository, options])
      const plan = expect.objectContaining({ ok: true })
      expect(planned).toMatchObject({ response: { result: { value: plan } } })
      const targetIdentity: unknown = Reflect.get(
        Reflect.get(Reflect.get(Reflect.get(Object(planned), 'response'), 'result'), 'value'),
        'targetIdentity',
      )
      const hookStarted = await installSlowHook(repository, 'pre-commit')

      const outcome = await abortWhen(
        'git:stacked-action:run-confirmed',
        [repository, options, targetIdentity],
        hookStarted,
      )

      expect(outcome.settled).toBe('aborted')
      expect(await subject(repository)).toBe('Stacked survives')
      expect(getCachedGitStatus(repository, LONG_TTL_MS)).toBeNull()
    },
  )

  it(
    'finishes a confirmed revert all and drops the cached status',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithCachedStatus()
      const candidate = await sendGitRequest('git:working-tree:revert-all-candidate', [repository])
      const fingerprint: unknown = Reflect.get(
        Reflect.get(Reflect.get(Reflect.get(Object(candidate), 'response'), 'result'), 'value'),
        'fingerprint',
      )
      let started = false

      // Revert runs no hook, so the connection closes on the next turn, once Git is under way.
      const outcome = await abortWhen(
        'git:working-tree:revert-all-confirmed',
        [repository, fingerprint],
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 0))
          started = true
        },
      )

      expect(started).toBe(true)
      expect(outcome.settled).toBe('aborted')
      expect(await readFile(path.join(repository, 'seed.txt'), 'utf8')).toBe('seed\n')
      expect(getCachedGitStatus(repository, LONG_TTL_MS)).toBeNull()
    },
  )
})
