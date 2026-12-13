import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
  repositoryTrackingMain,
  workspaceRoot,
} from './push-destination.test-harness'

const { pushCurrentBranch } = await import('../push-service')
const { getLocalVcsStatus } = await import('../vcs-status-service')

describe('where a push lands', () => {
  it(
    'reports the configured current-branch destination, not the fetch upstream',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      /*
       * `feature` fetches from origin/main but push.default=current writes origin/feature. The Summary must
       * describe the latter because that is the mutation it will perform.
       */
      const { work } = await repositoryTrackingMain()

      const result = await getLocalVcsStatus(work)

      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.status.refName).toBe('feature')
      expect(result.status.pushTargetRef).toBe('feature')
      expect(result.status.isDefaultRef).toBe(false)
      expect(result.status.pushTargetIsDefaultRef).toBe(false)
    },
  )

  it(
    'pins the destination resolved from push.default=current',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      /*
       * The destination is resolved using Git's own push ref atoms and then named explicitly, so a config
       * race cannot move it between confirmation and mutation.
       */
      const { remote, work } = await repositoryTrackingMain()

      const result = await pushCurrentBranch(work)

      expect(result.ok).toBe(true)
      expect(result.message).toContain('origin/feature')
      expect(result.destination).toMatchObject({ remote: 'origin', branch: 'feature' })
      expect(await git(remote, ['log', '--format=%s', '-1', 'refs/heads/feature'])).toBe(
        'feature work',
      )
      expect(await git(remote, ['log', '--format=%s', '-1', 'refs/heads/main'])).toBe('base')
    },
  )

  it(
    'reports and writes the upstream branch when push.default=upstream',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      const { remote, work } = await repositoryTrackingMain('upstream')

      const status = await getLocalVcsStatus(work)
      expect(status).toMatchObject({
        ok: true,
        status: { pushTargetRef: 'main', pushTargetIsDefaultRef: true },
      })

      const result = await pushCurrentBranch(work)
      expect(result).toMatchObject({
        ok: true,
        destination: { remote: 'origin', branch: 'main' },
      })
      expect(await git(remote, ['log', '--format=%s', '-1', 'refs/heads/main'])).toBe(
        'feature work',
      )
    },
  )

  it(
    "honors branch pushRemote and checks that remote's default ref",
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      const { work } = await repositoryTrackingMain()
      const fork = path.join(workspaceRoot(), 'fork.git')
      await git(workspaceRoot(), ['init', '--quiet', '--bare', '-b', 'main', fork])
      await git(work, ['remote', 'add', 'fork', fork])
      await git(work, ['push', '--quiet', 'fork', 'main'])
      await git(work, ['remote', 'set-head', 'fork', 'main'])
      await git(work, ['config', 'branch.feature.pushRemote', 'fork'])

      const status = await getLocalVcsStatus(work)
      expect(status).toMatchObject({
        ok: true,
        status: { pushTargetRef: 'feature', pushTargetIsDefaultRef: false },
      })

      const result = await pushCurrentBranch(work)
      expect(result).toMatchObject({
        ok: true,
        destination: { remote: 'fork', branch: 'feature' },
      })
      expect(await git(fork, ['log', '--format=%s', '-1', 'refs/heads/feature'])).toBe(
        'feature work',
      )
    },
  )

  it(
    'fails closed when pushurl points at a repository with unknown default metadata',
    {
      timeout: REAL_GIT_TEST_TIMEOUT_MS,
    },
    async () => {
      const { work } = await repositoryTrackingMain()
      await git(work, ['branch', '-m', 'develop'])
      const pushRepository = path.join(workspaceRoot(), 'push-repository.git')
      await git(workspaceRoot(), ['init', '--quiet', '--bare', '-b', 'develop', pushRepository])
      await git(work, ['remote', 'set-url', '--push', 'origin', pushRepository])

      const status = await getLocalVcsStatus(work)

      expect(status).toMatchObject({
        ok: true,
        status: {
          refName: 'develop',
          pushTargetRef: 'develop',
          pushTargetIsDefaultRef: true,
        },
      })
    },
  )
})
