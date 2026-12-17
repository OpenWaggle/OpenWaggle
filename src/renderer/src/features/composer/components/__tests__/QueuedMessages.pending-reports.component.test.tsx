import { SessionId } from '@shared/types/brand'
import type { SessionPendingReport } from '@shared/types/session-pending-report'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sessionFollowUpQueueOptions, useSessionPendingReports } from '@/features/chat/hooks'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const SESSION = SessionId('session-worker')
const QUEEN = SessionId('session-queen')

const api = vi.hoisted(() => ({
  querySessionControl: vi.fn(),
  mutateSessionControl: vi.fn(),
  listSessionPendingReports: vi.fn(),
}))
const navigate = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', () => ({ api }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => navigate,
}))

import { QueuedMessages } from '../QueuedMessages'

const REPORT: SessionPendingReport = {
  reportId: 'report-1',
  sourceSessionId: QUEEN,
  sourceSessionTitle: 'Release Queen',
  content:
    'Use the existing retry helper.\nKeep the new test in the integration tier, next to the others.',
  createdAt: Date.UTC(2026, 11, 16, 14, 32),
}

/** The queue as the Host reads it: empty, with or without a Run in progress. */
function queueList(activeRunId: string | null) {
  return {
    contractVersion: 2,
    requestId: 'query',
    outcome: {
      operation: 'queue-list',
      sessionId: SESSION,
      queueState: 'running',
      queueRevision: 0,
      activeRunId,
      items: [],
      omittedBodyCount: 0,
    },
  }
}

/** The queue with the reports the dock reads for it, as `ChatComposerDock` composes them. */
function QueueWithReports() {
  const pendingReports = useSessionPendingReports(SESSION)
  return (
    <QueuedMessages
      sessionId={SESSION}
      onSteer={vi.fn()}
      isStreaming={false}
      onToast={vi.fn()}
      pendingReports={pendingReports}
    />
  )
}

function renderDock() {
  return renderWithQueryClient(<QueueWithReports />)
}

async function reportRow() {
  const list = await screen.findByRole('list', { name: 'Pending reports' })
  return within(list).getByRole('button', { name: /Report from Release Queen/ })
}

describe('pending reports above the composer', () => {
  beforeEach(() => {
    navigate.mockReset().mockResolvedValue(undefined)
    api.mutateSessionControl.mockReset()
    api.querySessionControl.mockReset().mockResolvedValue(queueList('run-1'))
    api.listSessionPendingReports.mockReset().mockResolvedValue([REPORT])
  })

  it.each([
    ['run-1', 'Waiting for the next model request'],
    [null, 'Waiting for the next run'],
  ] as const)(
    'lists a report the Session has not read, read-only, with its state (Run %s)',
    async (activeRunId, state) => {
      api.querySessionControl.mockResolvedValue(queueList(activeRunId))
      renderDock()

      const row = await reportRow()
      expect(row).toHaveTextContent('Use the existing retry helper…')
      await waitFor(() => expect(row).toHaveTextContent(state))
      expect(row).toHaveAttribute('aria-expanded', 'false')
      expect(api.listSessionPendingReports).toHaveBeenCalledWith(SESSION)
      // It belongs to the sender: nothing edits, removes or sends it.
      const item = row.closest('li')
      if (item === null) throw new Error('The report row is not a list item.')
      expect(within(item).getAllByRole('button')).toEqual([row])
    },
  )

  it('opens the whole report with when it was sent, its sender and why it is read-only', async () => {
    renderDock()

    fireEvent.click(await reportRow())

    expect(await reportRow()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/Keep the new test in the integration tier/)).toBeInTheDocument()
    expect(screen.getByText('Read-only: it belongs to the sender')).toBeInTheDocument()
    const sent = screen.getByText(/^Sent/).querySelector('time')
    expect(sent).toHaveAttribute('dateTime', new Date(REPORT.createdAt).toISOString())

    fireEvent.click(screen.getByRole('button', { name: 'Open Release Queen' }))
    expect(navigate).toHaveBeenCalledWith({
      to: '/sessions/$sessionId',
      params: { sessionId: String(QUEEN) },
    })
  })

  it('names a sender gone from the catalog as another Session', async () => {
    api.listSessionPendingReports.mockResolvedValue([{ ...REPORT, sourceSessionTitle: null }])
    renderDock()

    expect(
      await screen.findByRole('button', { name: /Report from another Session/ }),
    ).toBeInTheDocument()
  })

  it('goes once a model request read it, when the Session queue is read again', async () => {
    const { client } = renderDock()
    await reportRow()

    api.listSessionPendingReports.mockResolvedValue([])
    // Delivery publishes `session-list-changed`, which re-reads the Session's queue.
    await act(() => client.invalidateQueries(sessionFollowUpQueueOptions(SESSION)))

    await waitFor(() =>
      expect(screen.queryByRole('list', { name: 'Pending reports' })).not.toBeInTheDocument(),
    )
  })
})
