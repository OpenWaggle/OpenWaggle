import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GITHUB,
  SOURCE,
  copyOn,
  hostsAnswer,
  part,
  shownRows,
} from './pull-requests-page.synced-fixtures'
import { hostApi, renderPullRequestsPage, resetPage, rows } from './pull-requests-page.test-utils'

/*
 * Focus in the list while a synced request's copies join and part (ADR 0109): the row keeps its
 * element, and a row that goes gives its focus to the row that holds its address.
 */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

beforeEach(() => {
  resetPage()
  bridge.api = hostApi()
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** As Chromium does and jsdom does not: a focused element that is removed gets a `focusout`. */
function focusoutOnRemoval() {
  const removeChild = Node.prototype.removeChild
  vi.spyOn(Node.prototype, 'removeChild').mockImplementation(function remove(this: Node, child) {
    const focused = document.activeElement
    if (focused !== null && child.contains(focused)) {
      focused.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    }
    return removeChild.call(this, child)
  })
}

describe('focus on a row whose other copy arrives', () => {
  // Failed against pull-request-synced-rows.ts `rowKeys` keying a joined row by its GitHub
  // copy's address: a Source row that GitHub's copy joined was a new element, and focus fell to
  // the page's body.
  it.each([
    ['GitHub', GITHUB],
    ['TanStack Source', SOURCE],
  ])('keeps the focused element when %s came first', async (_name, first) => {
    await hostsAnswer(null, part(first.repository.provider, [first]))
    const page = await renderPullRequestsPage()
    await waitFor(() => expect(shownRows()).toEqual([[first.url, null, null]]))
    const focused = rows()[0]
    focused?.focus()

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, null]]))
    expect(document.activeElement).toBe(focused)
  })

  // Failed against components/PullRequestsList.tsx without `useRowFocusKept`, and against the hook
  // taking every `focusout` for leaving the list: the Source row of a parted pair went when the
  // pair joined again, and focus fell to the page's body.
  it('focuses the joined row when the focused row of a parted pair goes', async () => {
    focusoutOnRemoval()
    const behind = copyOn('tanstack-source', '05ac9e2')
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [behind]))
    const page = await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(2))
    rows()
      .find((row) => row.dataset.url === SOURCE.url)
      ?.focus()

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, null]]))
    await waitFor(() => expect(document.activeElement).toBe(rows()[0]))
  })

  it('leaves focus the person moved out of the list', async () => {
    const behind = copyOn('tanstack-source', '05ac9e2')
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [behind]))
    const page = await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(2))
    rows()[1]?.focus()
    rows()[1]?.blur()

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, null]]))
    expect(document.activeElement).toBe(document.body)
  })

  // Failed against hooks/useRowFocusKept.ts restoring when `focused` changed: focusing a row and
  // moving focus out in one task took it back to the row once the effect ran.
  it('does not take focus back from the person who moved it out right after focusing a row', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(1))

    act(() => {
      rows()[0]?.focus()
      rows()[0]?.blur()
    })

    expect(document.activeElement).toBe(document.body)
  })

  // Failed against hooks/useRowFocusKept.ts setting `inside` on any `focusin`: focus on a failed
  // host's Retry counted as focus in the rows, and when Retry went, focus jumped to the last
  // focused row.
  it('leaves focus that was on Retry when Retry goes', async () => {
    focusoutOnRemoval()
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', 'failed'))
    const page = await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(1))
    rows()[0]?.focus()
    screen.getAllByRole('button', { name: 'Retry' })[0]?.focus()

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, null]]))
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(document.activeElement).toBe(document.body)
  })

  // Failed against PullRequestRow.tsx giving the "+" control no `onFocus`: focus on the control of
  // a row whose button never had focus left no address, and when the pair parted and the control
  // went, focus fell to the page's body.
  it('focuses the row when its focused "+" control goes as the pair parts', async () => {
    focusoutOnRemoval()
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    const page = await renderPullRequestsPage()
    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, null]]))
    screen.getByRole('button', { name: /^Open the TanStack Source copy of/ }).focus()

    const behind = copyOn('tanstack-source', '05ac9e2')
    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', [behind]))

    await waitFor(() => expect(rows()).toHaveLength(2))
    await waitFor(() => expect(document.activeElement).toBe(rows()[0]))
    expect(rows()[0]?.dataset.url).toBe(GITHUB.url)
  })
})
