import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { describe, expect, it, vi } from 'vitest'
import { GITHUB_CHANGE_REQUEST_CAPABILITIES } from '../../../adapters/source-control/github-driver/github-change-request-driver'
import { GITLAB_CHANGE_REQUEST_CAPABILITIES } from '../../../adapters/source-control/gitlab-driver/gitlab-change-request-driver'
import { TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES } from '../../../adapters/source-control/tanstack-source-driver/tanstack-source-change-request-driver'
import { listChangeRequestsFromWindow } from '../change-request-page-api'
import { effectiveCapabilities } from '../change-request-service-registry'
import { pageBackend, row } from './change-request-page-fixtures'
import { fakeDriver, ok } from './change-request-service-fixtures'

/*
 * The Checks filter of the Pull requests page needs rows that say how their checks stand (#702
 * PR 5). change-request-page-list.ts sent the driver's `checks` flag, which says the Checks tab
 * works, so the page offered the filter with TanStack Source alone, whose list rows all answer
 * `unknown`, and the filter then hid every row.
 */

const SOURCE = { provider: 'tanstack-source', host: 'source.tanstack.com' } as const
const QUERY: ChangeRequestListQuery = { view: 'review-requested', state: 'open', filters: {} }
const REPOSITORY = { ...SOURCE, owner: 'acme', repository: 'app' }

function sourceDriver() {
  const listInvolvingViewer = vi.fn(async () =>
    ok({ items: [row(7, REPOSITORY, { checksState: 'unknown' })], nextCursor: null }),
  )
  // Its Checks tab works: the driver reads a request's checks.
  const checks = vi.fn(async () =>
    ok<ChangeRequestChecks>({ headCommit: 'abc', state: 'passing', checks: [] }),
  )
  return fakeDriver(
    { id: 'tanstack-source', listInvolvingViewer, checks },
    { ...TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES, hostListFilters: [] },
  )
}

describe("a host's rows and the Checks filter", () => {
  it('are said to carry their checks by GitHub and GitLab, and not by TanStack Source', () => {
    expect(GITHUB_CHANGE_REQUEST_CAPABILITIES.listChecks).toBe(true)
    expect(GITLAB_CHANGE_REQUEST_CAPABILITIES.listChecks).toBe(true)
    // The Checks tab of a TanStack Source request still works.
    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES).toMatchObject({
      checks: true,
      listChecks: false,
    })
  })

  it('tell the page that a TanStack Source host cannot be filtered by checks', async () => {
    const { backend } = pageBackend([sourceDriver()], { hosts: [SOURCE] })

    const answer = await listChangeRequestsFromWindow(QUERY, backend)

    expect(answer).toMatchObject({
      ok: true,
      value: {
        hosts: [{ host: SOURCE.host, capabilities: { checks: false, hostWideList: true } }],
      },
    })
  })

  it('keep a host from filtering by checks itself when its rows do not say them', () => {
    const declared = { hostWideList: true, hostListFilters: ['draft', 'checks'] } as const
    const listInvolvingViewer = vi.fn()

    expect(
      effectiveCapabilities(fakeDriver({ listInvolvingViewer }, { ...declared, listChecks: true }))
        .hostListFilters,
    ).toEqual(['draft', 'checks'])
    expect(
      effectiveCapabilities(fakeDriver({ listInvolvingViewer }, { ...declared, listChecks: false }))
        .hostListFilters,
    ).toEqual(['draft'])
  })
})
