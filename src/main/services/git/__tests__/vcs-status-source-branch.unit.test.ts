import { afterEach, describe, expect, it, vi } from 'vitest'
import { configureChangeRequestDrivers } from '../../source-control/change-request-service-runtime'
import {
  detail,
  fakeDriver,
  ok,
} from '../../source-control/__tests__/change-request-service-fixtures'
import { WORKING_PATH } from '../../source-control/__tests__/source-control-test-deps'
import {
  SOURCE_PULL_7,
  SOURCE_REMOTE,
  SOURCE_REPOSITORY,
  sourceResolutionDeps,
  sourceSettingsAccess,
} from '../../source-control/__tests__/source-working-tree.test-support'
import {
  type FoundChangeRequest,
  installFoundChangeRequestListener,
} from '../../source-control/found-change-request-listener'

/*
 * The branch badge and the link from a pushed branch for a TanStack Source working tree (#702
 * PR 5). openWorkingTreeSourceControl answered `sourceControl: null` for a provider without a CLI
 * adapter, so the remote status never asked the change-request service and found no request.
 */

const live = vi.hoisted(() => ({ deps: () => ({}), access: () => ({}) }))
vi.mock('../../source-control/live-resolution-deps', () => ({
  createLiveSourceControlResolutionDeps: () => live.deps(),
}))
vi.mock('../../source-control/project-root', () => ({
  projectSettingsKey: async (path: string) => path,
}))
vi.mock('../../source-control/source-control-runtime', () => ({
  sourceControlSettingsAccess: () => live.access(),
}))

const { resolveOpenChangeRequest } = await import('../vcs-status-source-control')
live.deps = sourceResolutionDeps
live.access = sourceSettingsAccess

afterEach(() => configureChangeRequestDrivers(null))

describe('the branch of a TanStack Source working tree', () => {
  it('shows its pull request and reports it, so the Sessions working there link it', async () => {
    const findForBranch = vi.fn(async () =>
      ok(
        detail({
          url: SOURCE_PULL_7,
          number: 7,
          headRef: 'feature',
          repository: SOURCE_REPOSITORY,
        }),
      ),
    )
    configureChangeRequestDrivers(
      [fakeDriver({ id: 'tanstack-source', findForBranch }, { branchLookup: true })],
      { ttlMs: 0 },
    )
    const found: FoundChangeRequest[] = []
    const release = installFoundChangeRequestListener((request) => found.push(request))

    const state = await resolveOpenChangeRequest(WORKING_PATH, 'feature', SOURCE_REMOTE)
    release()

    expect(state.changeRequest).toMatchObject({ url: SOURCE_PULL_7, headRef: 'feature' })
    expect(findForBranch).toHaveBeenCalledWith(
      expect.objectContaining({ repository: SOURCE_REPOSITORY }),
      'feature',
    )
    expect(found).toEqual([
      expect.objectContaining({ workingPath: WORKING_PATH, refName: 'feature' }),
    ])
  })
})
