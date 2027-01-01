import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSectionWith, PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

/* The header's Closes row: the issues the description names, each opening on the Issues tab. */

const mocks = vi.hoisted(() => ({ readChangeRequest: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
  }),
}))

async function renderWithBody(body: string) {
  const page: ChangeRequestPageDetail = {
    ...PAGE_DETAIL,
    detail: { ...PAGE_DETAIL.detail, body },
  }
  mocks.readChangeRequest.mockImplementation(answerSectionWith(page))
  const view = await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestDetail
        url={REQUEST_URL}
        onClose={vi.fn()}
        listHidden={false}
        onToggleList={vi.fn()}
      />
    </QueryClientProvider>,
  )
  await screen.findByText('Reviewers')
  return view
}

afterEach(cleanup)

describe('the header’s Closes row', () => {
  it('is left out when the description closes nothing', async () => {
    await renderWithBody('Only mentions #12.')

    expect(screen.queryByText('Closes')).toBeNull()
  })

  it('opens a closed issue on the Issues tab', async () => {
    const view = await renderWithBody('Closes #12')

    fireEvent.click(await screen.findByRole('button', { name: '#12' }))

    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe('/pages/pull-requests-issues')
    })
    expect(view.router.state.location.search).toEqual({
      issue: 'https://github.com/acme/tools/issues/12',
    })
  })
})
