import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GITHUB, SOURCE, copyOn, hostsAnswer, part } from './pull-requests-page.synced-fixtures'
import { NO_FILTERS } from '../../lib/pull-request-filters'
import { usePullRequestsViewStore } from '../../state/pull-requests-view-store'
import { host, hostApi, renderPullRequestsPage, resetPage } from './pull-requests-page.test-utils'

/*
 * The detail's switch between a synced request's GitHub and TanStack Source copies (ADR 0109).
 * Each copy is read from its own host.
 */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

let api = hostApi()

beforeEach(() => {
  resetPage()
  api = hostApi()
  bridge.api = api
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("the detail's switch between a synced request's copies", () => {
  const copyShown = () =>
    within(screen.getByRole('group', { name: 'Showing the copy on' }))
      .getAllByRole('button')
      .map((button) => [button.textContent, button.getAttribute('aria-pressed')])

  // Failed against ChangeRequestDetailSlot.tsx with no PullRequestCopySwitch: the detail named one
  // copy and offered no way to the other.
  it('shows which copy is open, and opens the other, as a new entry in the history', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    const page = await renderPullRequestsPage(`?request=${encodeURIComponent(GITHUB.url)}`)

    await waitFor(() =>
      expect(copyShown()).toEqual([
        ['GitHub', 'true'],
        ['TanStack Source', 'false'],
      ]),
    )
    fireEvent.click(screen.getByRole('button', { name: 'TanStack Source' }))

    await waitFor(() => expect(page.router.state.location.search).toEqual({ request: SOURCE.url }))
    expect(copyShown()).toEqual([
      ['GitHub', 'false'],
      ['TanStack Source', 'true'],
    ])
    // The detail below reads the Source copy from its own host.
    await waitFor(
      () =>
        expect(
          api.readChangeRequest.mock.calls.some(
            ([target, request]) => target.url === SOURCE.url && request === 'detail',
          ),
        ).toBe(true),
      { timeout: 5000 },
    )
    page.router.history.back()
    await waitFor(() => expect(page.router.state.location.search).toEqual({ request: GITHUB.url }))
  })

  it('has no switch for a request on one host, nor once the copies part', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    const page = await renderPullRequestsPage(`?request=${encodeURIComponent(GITHUB.url)}`)
    await screen.findByRole('group', { name: 'Showing the copy on' })

    await hostsAnswer(
      page,
      part('github', [GITHUB]),
      part('tanstack-source', [copyOn('tanstack-source', '05ac9e2')]),
    )

    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Showing the copy on' })).toBeNull(),
    )
  })

  // Failed against PullRequestsPage.tsx passing `lists.copies.get(selected)`: the switch went
  // while the lists of another filter were read, and when a copy's host failed.
  it('keeps the switch while the lists are read again under another filter', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    await renderPullRequestsPage(`?request=${encodeURIComponent(GITHUB.url)}`)
    await screen.findByRole('group', { name: 'Showing the copy on' })

    host.lists.clear()
    act(() => usePullRequestsViewStore.setState({ filters: { ...NO_FILTERS, draft: false } }))

    await waitFor(() =>
      expect(
        api.listHostChangeRequests.mock.calls.some(([query]) => query.filters.draft === false),
      ).toBe(true),
    )
    expect(screen.getByRole('group', { name: 'Showing the copy on' })).toBeVisible()
  })

  it("keeps the switch while a copy's host fails, and lets it go once both hosts answer apart", async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    const page = await renderPullRequestsPage(`?request=${encodeURIComponent(GITHUB.url)}`)
    await screen.findByRole('group', { name: 'Showing the copy on' })

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', 'failed'))
    await waitFor(() =>
      expect(screen.getAllByText(/The host did not answer/).length).toBeGreaterThan(0),
    )
    expect(screen.getByRole('group', { name: 'Showing the copy on' })).toBeVisible()

    await hostsAnswer(
      page,
      part('github', [GITHUB]),
      part('tanstack-source', [copyOn('tanstack-source', '05ac9e2')]),
    )
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Showing the copy on' })).toBeNull(),
    )
  })
})
