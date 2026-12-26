import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSection, PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

/*
 * The header's sentence for a merge refused because new commits arrived: it stays while the Code
 * tab still shows the commits before them, and goes once it shows the new ones or on the next write.
 */

const MOVED = 'b'.repeat(40)
const SENTENCE =
  'New commits arrived (now at bbbbbbb), so this was not merged. Look at them in Commits or Code, then merge again.'

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  writeChangeRequest: vi.fn(),
  readChangeRequestLinkedSessions: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    writeChangeRequest: mocks.writeChangeRequest,
    readChangeRequestLinkedSessions: mocks.readChangeRequestLinkedSessions,
    onSessionHostEvent: () => () => undefined,
    onSessionHostResyncRequired: () => () => undefined,
  }),
}))

/** The fixture request, open and mergeable, with its diff on the Code tab. */
function pageAt(headCommit: string) {
  const page: ChangeRequestPageDetail = {
    ...PAGE_DETAIL,
    detail: {
      ...PAGE_DETAIL.detail,
      headCommit,
      merge: { allowed: true, reason: null, methods: ['squash'] },
      mergeability: 'mergeable',
      checksState: 'passing',
    },
    capabilities: {
      ...NO_CHANGE_REQUEST_CAPABILITIES,
      diff: true,
      actions: ['merge'],
      mergeMethods: ['squash'],
    },
    projectPath: '/work/tools',
  }
  return page
}

type SectionRequest = Parameters<typeof answerSection>[1]

function answerAt(headCommit: string) {
  mocks.readChangeRequest.mockImplementation((target: unknown, request: SectionRequest) =>
    request === 'detail'
      ? Promise.resolve({ section: 'detail', outcome: { ok: true, value: pageAt(headCommit) } })
      : answerSection(target, request),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  answerAt(PAGE_DETAIL.detail.headCommit ?? '')
  mocks.readChangeRequestLinkedSessions.mockResolvedValue({ requests: [] })
})

async function renderOn(tab: 'code' | 'commits') {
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
  await screen.findByRole('heading', { name: /Host: bound glab api calls/u })
}

function detailReads() {
  return mocks.readChangeRequest.mock.calls.filter(([, request]) => request === 'detail').length
}

/** Merges at the head the header shows, while the Host has new commits: it answers head-moved. */
async function mergeAfterAPush() {
  answerAt(MOVED)
  mocks.writeChangeRequest.mockResolvedValue({
    status: 'head-moved',
    headCommit: MOVED,
    message: 'New commits arrived after you looked. Nothing was merged.',
  })
  await userEvent.click(screen.getByRole('button', { name: 'Squash and merge' }))
  return screen.findByText(SENTENCE)
}

describe('ChangeRequestDetail new commits after a refused merge', () => {
  // Checked against `shownPin !== answer.pin` in detail-actions.ts `newCommitsSeen`, and
  // `useReportCodePin(reads.pin)` in ChangeRequestCodeTab.tsx.
  it('keeps the sentence while the Code tab shows the old commits, and drops it once they load', async () => {
    await renderOn('code')
    // The Code tab loads in its own chunk; it pins the head it opens on.
    await screen.findByLabelText('Changed files', undefined, { timeout: 10_000 })
    await mergeAfterAPush()

    const [load] = await screen.findAllByRole(
      'button',
      { name: 'Load new commits' },
      { timeout: 10_000 },
    )
    if (load === undefined) throw new Error('expected Load new commits')
    expect(screen.getByText(SENTENCE)).toBeVisible()

    await userEvent.click(load)
    await waitFor(() => expect(screen.queryByText(SENTENCE)).toBeNull())
  }, 20_000)

  // Checked against `shownPin !== null` in detail-actions.ts `newCommitsSeen`.
  it('keeps the sentence where the Code tab was never opened', async () => {
    await renderOn('commits')
    await mergeAfterAPush()

    // The detail reads again after the refusal, at the new head; the sentence stays.
    await waitFor(() => expect(detailReads()).toBeGreaterThan(1))
    expect(screen.getByText(SENTENCE)).toBeVisible()
  })

  // Checked against `setAnswer(null)` in use-detail-write.ts `run`.
  it('drops the sentence on the next write from the header', async () => {
    await renderOn('commits')
    await mergeAfterAPush()
    mocks.writeChangeRequest.mockReturnValue(new Promise(() => undefined))

    await userEvent.click(screen.getByRole('button', { name: 'Squash and merge' }))

    await waitFor(() => expect(screen.queryByText(SENTENCE)).toBeNull())
  })
})
