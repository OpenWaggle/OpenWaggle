import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  git,
  repositories,
} from '../../../application/__tests__/change-request-work-on.test-support'
import { configureChangeRequestDrivers } from '../../source-control/change-request-service-runtime'
import {
  detail,
  fakeDriver,
  ok,
} from '../../source-control/__tests__/change-request-service-fixtures'

/*
 * A Session's checkout of a TanStack Source request, through `checkoutChangeRequest` (#702 PR 5).
 * It read the repository through resolveSourceControlProvider, null for Source, so the request
 * list was empty and both adoptions answered "No supported source control provider."
 */

const SOURCE: SourceControlRepositoryIdentity = {
  provider: 'tanstack-source',
  host: 'source.example.test',
  owner: 'acme',
  repository: 'app',
}
const URL_7 = 'https://source.example.test/@acme/app/pull/7'

vi.mock('../../source-control/change-request-provider', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../source-control/change-request-provider')>()
  return {
    ...real,
    resolveSourceControlRepository: async () => ({
      repository: SOURCE,
      info: { id: SOURCE.provider, host: SOURCE.host },
      remoteName: 'origin',
      provider: null,
    }),
  }
})

vi.mock('../../source-control/git-host-sign-in', () => ({
  gitSignInFor: async () => ({ credential: null, advice: null }),
}))

const { checkoutChangeRequest, listChangeRequests } = await import('../change-request-operations')

afterEach(() => configureChangeRequestDrivers(null))

function sourceDriver(own: Partial<ChangeRequestDetail> = {}) {
  const request = detail({ url: URL_7, number: 7, headRef: 'feature', repository: SOURCE, ...own })
  const findForBranch = vi.fn(async () => ok(request))
  configureChangeRequestDrivers(
    [
      fakeDriver(
        {
          id: 'tanstack-source',
          findForBranch,
          summary: vi.fn(async () => ok(request)),
          list: vi.fn(async () => ok({ items: [request], nextCursor: null })),
        },
        { branchLookup: true },
      ),
    ],
    { ttlMs: 0 },
  )
  return { findForBranch }
}

describe("a Session's checkout of a TanStack Source request", () => {
  it("lists the repository's open requests for the Session to pick from", async () => {
    sourceDriver()
    const { project } = await repositories()

    expect(await Effect.runPromise(listChangeRequests(project))).toMatchObject({
      ok: true,
      changeRequests: [{ url: URL_7, headRef: 'feature' }],
    })
  })

  it("fetches a worktree Session's base from the request's numbered ref", async () => {
    sourceDriver()
    const { project, feature } = await repositories()

    expect(await Effect.runPromise(checkoutChangeRequest(project, URL_7, 'fetch'))).toEqual({
      ok: true,
      reference: 'refs/openwaggle/change-requests/7',
    })
    expect(await git(project, ['rev-parse', 'refs/openwaggle/change-requests/7'])).toBe(feature)
  })

  // change-request-operations.ts passed only the request's address, and the numbered ref it names
  // is missing from a TanStack Source repository of its own (live, 27 Dec 2026).
  it("fetches a worktree Session's base from the head's branch when the host has no numbered ref", async () => {
    const url = 'https://source.example.test/@acme/app/pull/9'
    const { project, feature } = await repositories()
    sourceDriver({ url, number: 9, headCommit: feature })

    expect(await Effect.runPromise(checkoutChangeRequest(project, url, 'fetch'))).toEqual({
      ok: true,
      reference: 'refs/openwaggle/change-requests/9',
    })
    expect(await git(project, ['rev-parse', 'refs/openwaggle/change-requests/9'])).toBe(feature)
  })

  it("checks a local Session's folder out on the request of the branch it picked", async () => {
    const { findForBranch } = sourceDriver()
    const { project } = await repositories()

    expect(await Effect.runPromise(checkoutChangeRequest(project, 'feature', 'checkout'))).toEqual({
      ok: true,
      reference: 'feature',
    })
    expect(findForBranch).toHaveBeenCalledWith(
      expect.objectContaining({ repository: SOURCE }),
      'feature',
    )
    expect(await git(project, ['symbolic-ref', '--short', 'HEAD'])).toBe('feature')
  })
})
