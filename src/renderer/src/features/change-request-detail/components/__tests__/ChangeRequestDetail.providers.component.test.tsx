import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { SourceControlProviderId } from '@shared/types/change-request'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSectionWith, EDITABLE_PAGE_DETAIL } from './detail-fixtures'

/*
 * The provider decides the detail's words and link shapes, and nothing else (ADR 0109): TanStack
 * Source is a provider of its own, not a host whose name is its address, and GitLab says "merge
 * request", `!` and "Target branch".
 */

const SOURCE_URL = 'https://source.tanstack.com/@acme/tools/pull/7'
const GITLAB_URL = 'https://gitlab.com/acme/tools/-/merge_requests/7'
const COMMIT = 'a41c9e2000000000000000000000000000000001'

const mocks = vi.hoisted(() => ({ readChangeRequest: vi.fn(), openExternal: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    openExternal: mocks.openExternal,
  }),
}))

function requestOn(provider: SourceControlProviderId, url: string, host: string) {
  const page: ChangeRequestPageDetail = {
    ...EDITABLE_PAGE_DETAIL,
    detail: {
      ...EDITABLE_PAGE_DETAIL.detail,
      url,
      number: 7,
      repository: { provider, host, owner: 'acme', repository: 'tools' },
    },
  }
  mocks.readChangeRequest.mockImplementation(answerSectionWith(page))
}

async function renderDetail(url: string, tab = 'conversation') {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestDetail url={url} onClose={vi.fn()} listHidden={false} onToggleList={vi.fn()} />
    </QueryClientProvider>,
    `/pages/pull-requests?tab=${tab}`,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.openExternal.mockResolvedValue(undefined)
})

describe('ChangeRequestDetail on each provider', () => {
  // Checked against the `tanstack-source` case of `commitUrl` in commit-url.ts: a TanStack Source
  // commit had no link, and the request's own link named the host by its address.
  it('names TanStack Source and opens a commit on its commit page', async () => {
    requestOn('tanstack-source', SOURCE_URL, 'source.tanstack.com')
    const user = userEvent.setup()
    await renderDetail(SOURCE_URL, 'commits')

    expect(
      await screen.findByRole('button', { name: 'Open pull request #7 on TanStack Source' }),
    ).toBeInTheDocument()
    await user.click(
      await screen.findByRole('button', { name: 'Open commit a41c9e2 on TanStack Source' }),
    )

    expect(mocks.openExternal).toHaveBeenCalledWith(
      `https://source.tanstack.com/@acme/tools/commit/${COMMIT}`,
    )
  })

  // Checked against `providerOfUrl` in ChangeRequestDetail.tsx: a request the detail could not
  // read named TanStack Source by its address, `source.tanstack.com`.
  it('names TanStack Source when it cannot read the request', async () => {
    mocks.readChangeRequest.mockResolvedValue({
      section: 'detail',
      outcome: { ok: false, code: 'not-found', message: 'Not Found' },
    })
    await renderDetail(SOURCE_URL)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'TanStack Source did not find this pull request',
    )
  })

  // Checked against `BASE_BRANCH_LABEL` in detail-words.ts and `changeRequestNumberText`.
  it('says merge request, `!` and Target branch on GitLab', async () => {
    requestOn('gitlab', GITLAB_URL, 'gitlab.com')
    const user = userEvent.setup()
    await renderDetail(GITLAB_URL)

    expect(
      await screen.findByRole('button', { name: 'Open merge request !7 on GitLab' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Edit title' }))
    const form = screen.getByRole('form', { name: 'Edit merge request !7' })
    expect(within(form).getByRole('textbox', { name: 'Target branch' })).toHaveValue('main')
  })
})
