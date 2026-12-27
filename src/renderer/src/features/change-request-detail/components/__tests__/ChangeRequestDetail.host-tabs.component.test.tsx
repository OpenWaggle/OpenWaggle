import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSectionWith, PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

/*
 * The detail draws the tabs the host can fill (ADR 0109): Code needs `diff`, Checks `checks`,
 * Commits `commits`. Conversation opens with the description, which every detail has, so it stays;
 * without `activity` it shows the description alone. A host is never asked for what it lacks.
 */

const mocks = vi.hoisted(() => ({ readChangeRequest: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
  }),
}))

function hostWith(capabilities: Partial<ChangeRequestCapabilities>) {
  const page = {
    ...PAGE_DETAIL,
    capabilities: {
      ...PAGE_DETAIL.capabilities,
      activity: false,
      diff: false,
      checks: false,
      checkLogs: false,
      commits: false,
      ...capabilities,
    },
  }
  mocks.readChangeRequest.mockImplementation(answerSectionWith(page))
}

/** The sections read, as their names. */
function sectionsRead() {
  return mocks.readChangeRequest.mock.calls.map((call) => {
    const request: unknown = call[1]
    return typeof request === 'object' && request !== null && 'section' in request
      ? request.section
      : request
  })
}

async function renderOnTab(tab: string) {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestDetail
        url={REQUEST_URL}
        onClose={vi.fn()}
        listHidden={false}
        onToggleList={vi.fn()}
      />
    </QueryClientProvider>,
    `/pages/pull-requests?tab=${tab}`,
  )
  await screen.findByRole('banner')
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('ChangeRequestDetail tabs on a host', () => {
  // Checked against `detailTabsFor` in detail-tab.ts and `tabs.map` in DetailTabs.tsx.
  it('draws only the tabs the host fills, in order', async () => {
    hostWith({ activity: true, checks: true })
    await renderOnTab('conversation')

    const names = (await screen.findAllByRole('tab')).map((tab) => tab.textContent)
    expect(names.map((name) => name?.replace(/\d.*$/u, ''))).toEqual(['Conversation', 'Checks'])
  })

  // Checked against `shownDetailTab` in detail-tab.ts: a link to a tab the host lacks opened an
  // empty panel.
  it('opens the first tab there is when the asked tab is one the host lacks', async () => {
    hostWith({ activity: true, checks: true })
    await renderOnTab('commits')

    expect(await screen.findByRole('tab', { name: /^Conversation/u })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(await screen.findByText('Looks right.')).toBeInTheDocument()
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Looks right.')
  })

  // Checked against `alone` in DetailTabs.tsx: one tab drew a strip with nothing to choose.
  it('draws no strip for a host with only the conversation, its body under the header', async () => {
    hostWith({ activity: true })
    await renderOnTab('code')

    expect(await screen.findByText('Looks right.')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByRole('tabpanel')).toBeNull()
  })

  // Checked against `capabilities.checks ? url : null` and the commits and conversation reads in
  // LoadedDetail.tsx, and `activity ? url : null` in ChangeRequestConversationTab.tsx.
  it('asks the host for nothing it lacks, and shows the description alone without activity', async () => {
    hostWith({})
    await renderOnTab('conversation')

    expect(await screen.findByText(/under the one-minute limit/u)).toBeInTheDocument()
    await waitFor(() => expect(sectionsRead()).toContain('detail'))
    expect(sectionsRead()).not.toContain('conversation')
    expect(sectionsRead()).not.toContain('checks')
    expect(sectionsRead()).not.toContain('commits')
    expect(screen.queryByText('Reading the conversation…')).toBeNull()
  })
})
