import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail as Detail } from '../ChangeRequestDetail'
import { answerSectionWith, PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

/* A request from a fork names its head with the fork's owner, as GitHub writes it, on every host. */

const mocks = vi.hoisted(() => ({ readChangeRequest: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
  }),
}))

async function renderWithHead(fork: Pick<ChangeRequestDetail, 'crossRepository' | 'headOwner'>) {
  const page: ChangeRequestPageDetail = {
    ...PAGE_DETAIL,
    detail: { ...PAGE_DETAIL.detail, ...fork },
  }
  mocks.readChangeRequest.mockImplementation(answerSectionWith(page))
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Detail url={REQUEST_URL} onClose={vi.fn()} listHidden={false} onToggleList={vi.fn()} />
    </QueryClientProvider>,
  )
  await screen.findByText('Reviewers')
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('the header’s head branch', () => {
  // Checked against `headBranchLabel(detail)` in DetailHeader.tsx: a fork's request read "from
  // dark-widgets", with nothing to say whose branch it is.
  it('names a fork’s branch with its owner', async () => {
    await renderWithHead({ crossRepository: true, headOwner: 'octo-dev' })

    const head = `octo-dev:${PAGE_DETAIL.detail.headRef}`
    expect(screen.getByTitle(head)).toHaveTextContent(head)
  })

  it.each([
    ['the head is in the same repository', { crossRepository: false, headOwner: 'octo-dev' }],
    ['the host names no owner', { crossRepository: true }],
  ] as const)('names the branch alone when %s', async (_case, fork) => {
    await renderWithHead(fork)

    expect(screen.getByTitle(PAGE_DETAIL.detail.headRef)).toBeInTheDocument()
    expect(screen.queryByText(/octo-dev/)).toBeNull()
  })
})
