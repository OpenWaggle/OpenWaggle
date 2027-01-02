import type { IssueFixedBy } from '@shared/types/issue-tracker'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { IssueFixedByRow } from '../IssueFixedByRow'

/* "Fixed by" opens the request on the Pull requests tab of the one page. */

const MERGED: IssueFixedBy = {
  url: 'https://github.com/acme/widgets/pull/7',
  number: 7,
  title: 'Bound the calls',
  state: 'merged',
}
const DRAFT: IssueFixedBy = {
  url: 'https://github.com/acme/widgets/pull/9',
  number: 9,
  title: 'Try a retry',
  state: 'draft',
}

afterEach(cleanup)

describe('IssueFixedByRow', () => {
  it('shows nothing when no request will close the issue', async () => {
    await renderInMemoryRouter(<IssueFixedByRow fixedBy={[]} />)

    expect(screen.queryByText('Fixed by')).toBeNull()
  })

  it('lists each request with its number, title and state', async () => {
    await renderInMemoryRouter(<IssueFixedByRow fixedBy={[MERGED, DRAFT]} />)

    expect(screen.getByText('Fixed by')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /#7 Bound the calls, merged/u })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /#9 Try a retry, draft/u })).toBeInTheDocument()
  })

  it('opens the request on the Pull requests tab', async () => {
    const view = await renderInMemoryRouter(<IssueFixedByRow fixedBy={[MERGED]} />)

    fireEvent.click(screen.getByRole('button', { name: /#7 Bound the calls/u }))

    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe('/pages/pull-requests-issues')
    })
    expect(view.router.state.location.search).toEqual({ request: MERGED.url })
  })
})
