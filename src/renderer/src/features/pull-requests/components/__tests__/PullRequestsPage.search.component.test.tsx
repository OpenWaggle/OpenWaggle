import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hostRows, pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import {
  host,
  hostApi,
  renderPullRequestsPage,
  resetPage,
  row,
  rows,
} from './pull-requests-page.test-utils'

/* The Pull requests tab's search box, narrowing the list as it is typed. */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

const PARSER = pageRow(1, { title: 'Fix the parser', author: 'lin' })
const THEME = pageRow(2, { title: 'Add a theme', author: 'ada' })
const DOCS = pageRow(3, { title: 'Update docs', author: 'lin' })

const box = () => screen.getByRole('textbox', { name: 'Search pull requests' })

beforeEach(() => {
  resetPage()
  bridge.api = hostApi()
  host.lists.set('review-requested', pageList(hostRows([PARSER])))
  host.lists.set('mine', pageList(hostRows([THEME])))
  host.lists.set('involved', pageList(hostRows([PARSER, THEME, DOCS])))
})

describe('the search box', () => {
  it('narrows every group to the rows that match, as it is typed, and comes back on clearing', async () => {
    await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(3))

    fireEvent.change(box(), { target: { value: 'lin' } })

    // By author: the review group's and Other's rows stay, Mine's goes.
    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(row('Fix the parser')).toBeTruthy()
    expect(row('Update docs')).toBeTruthy()
    fireEvent.change(box(), { target: { value: 'theme' } })
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(row('Add a theme')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await waitFor(() => expect(rows()).toHaveLength(3))
  })

  it('keeps Show more while the rows read so far do not match, and filters the page it reads', async () => {
    host.lists.set('mine', pageList(hostRows([THEME], { nextCursor: 'next' })))
    host.lists.set('involved', pageList(hostRows([THEME])))
    host.pages.set(
      'github.com:next',
      pageList(hostRows([pageRow(4, { title: 'Older parser work' })])),
    )
    await renderPullRequestsPage()
    await waitFor(() => expect(rows().length).toBeGreaterThan(0))

    fireEvent.change(box(), { target: { value: 'parser' } })

    // Nothing read so far matches, yet a next page exists: it is not "nothing matches".
    expect(screen.queryByText('Nothing matches your search or filters')).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    await waitFor(() => expect(row('Older parser work')).toBeTruthy())
    expect(screen.queryByText('Add a theme')).toBeNull()
  })

  it('says nothing matches, and Clear filters empties the box too', async () => {
    await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(3))

    fireEvent.change(box(), { target: { value: 'no such request' } })

    expect(await screen.findByText('Nothing matches your search or filters')).toBeTruthy()
    expect(screen.queryAllByRole('button', { name: /pull request:/ })).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(rows()).toHaveLength(3))
    expect(box()).toHaveValue('')
  })
})
