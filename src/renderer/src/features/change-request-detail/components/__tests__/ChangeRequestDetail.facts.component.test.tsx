import type { ChangeRequestState } from '@shared/types/change-request'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSectionWith, PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

/* The header's facts in the words of the request's state. */

const mocks = vi.hoisted(() => ({ readChangeRequest: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
  }),
}))

/** A request no one reviewed or was asked to: no activity read, no reviewer requested. */
async function renderUnreviewed(state: ChangeRequestState) {
  const page: ChangeRequestPageDetail = {
    ...PAGE_DETAIL,
    capabilities: { ...PAGE_DETAIL.capabilities, activity: false },
    detail: { ...PAGE_DETAIL.detail, state, requestedReviewers: [] },
  }
  mocks.readChangeRequest.mockImplementation(answerSectionWith(page))
  await renderInMemoryRouter(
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
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('the header’s Reviewers', () => {
  it('says None yet while the request is open', async () => {
    await renderUnreviewed('open')

    expect(screen.getByText('None yet')).toBeInTheDocument()
  })

  // Checked against `finished ? 'None' : 'None yet'` in DetailFacts.tsx: a merged request read
  // "None yet", as if a review could still come (seen on TanStack Source #745).
  it.each(['merged', 'closed'] as const)('says None once the request is %s', async (state) => {
    await renderUnreviewed(state)

    expect(screen.queryByText('None yet')).toBeNull()
    expect(screen.getByText('None')).toBeInTheDocument()
  })
})

describe('the header’s Merge line', () => {
  // DetailFacts drew a clear verdict as "Nothing blocks a merge." alone and dropped its notes,
  // so two runs waiting for approval went unsaid.
  it('notes the workflow runs that wait for approval beside a clear verdict', async () => {
    const waitingOn = { kind: 'workflow-approval' as const, author: 'mona' }
    const page: ChangeRequestPageDetail = {
      ...PAGE_DETAIL,
      capabilities: { ...PAGE_DETAIL.capabilities, activity: false, checks: false },
      detail: {
        ...PAGE_DETAIL.detail,
        reviewDecision: 'approved',
        merge: { allowed: true, reason: null, methods: ['squash'] },
        checks: [
          { name: 'CI', status: 'pending', url: null, waitingOn },
          { name: 'Performance Gate', status: 'pending', url: null, waitingOn },
        ],
      },
    }
    mocks.readChangeRequest.mockImplementation(answerSectionWith(page))
    await renderInMemoryRouter(
      <QueryClientProvider client={createRendererQueryClient()}>
        <ChangeRequestDetail
          url={REQUEST_URL}
          onClose={vi.fn()}
          listHidden={false}
          onToggleList={vi.fn()}
        />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Nothing blocks a merge.')).toBeInTheDocument()
    expect(
      screen.getByText(
        '2 workflow runs wait for approval; the checks they start are not counted yet.',
      ),
    ).toBeInTheDocument()
  })
})
