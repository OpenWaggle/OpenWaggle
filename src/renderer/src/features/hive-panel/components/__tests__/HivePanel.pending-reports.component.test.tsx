import { SessionId } from '@shared/types/brand'
import type { SessionPendingReport } from '@shared/types/session-pending-report'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sessionFollowUpQueueOptions } from '@/features/chat/hooks'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const QUEEN = SessionId('session-queen')
const WORKER = SessionId('session-worker')

const api = vi.hoisted(() => ({
  listSessionPendingReports: vi.fn(),
  wakeSessionForPendingReports: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api }))

import { HivePendingReportsTray } from '../HivePendingReportsTray'

const REPORT: SessionPendingReport = {
  reportId: 'report-1',
  sourceSessionId: WORKER,
  sourceSessionTitle: 'VOY-1728',
  content: 'ADR will be 0090.\nSecond line with details.',
  createdAt: Date.UTC(2026, 11, 21, 11, 44),
}

describe('HivePendingReportsTray', () => {
  const onOpenSession = vi.fn()

  beforeEach(() => {
    onOpenSession.mockReset()
    api.listSessionPendingReports.mockReset().mockResolvedValue([REPORT])
    api.wakeSessionForPendingReports
      .mockReset()
      .mockResolvedValue({ status: 'started', runId: 'run-wake-1' })
    useUIStore.setState({ toastMessage: null })
  })

  it('renders nothing when the Session has no pending reports', async () => {
    api.listSessionPendingReports.mockResolvedValue([])
    renderWithQueryClient(
      <HivePendingReportsTray onOpenSession={onOpenSession} running={false} sessionId={QUEEN} />,
    )

    await waitFor(() => expect(api.listSessionPendingReports).toHaveBeenCalledWith(QUEEN))
    expect(screen.queryByRole('button', { name: /pending FYI/ })).not.toBeInTheDocument()
  })

  it.each([
    [false, 'FYI · read on next run', true],
    [true, 'Read on next model request', false],
  ] as const)(
    'starts collapsed and shows accurate state copy and Wake button (running=%s)',
    async (running, expectedCopy, expectsWakeButton) => {
      renderWithQueryClient(
        <HivePendingReportsTray
          onOpenSession={onOpenSession}
          running={running}
          sessionId={QUEEN}
        />,
      )

      const toggle = await screen.findByRole('button', { name: '1 pending FYI report' })
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('list', { name: 'Pending reports' })).not.toBeInTheDocument()

      const wakeButton = screen.queryByRole('button', { name: 'Wake to read' })
      if (expectsWakeButton) {
        expect(wakeButton).toBeInTheDocument()
      } else {
        expect(wakeButton).not.toBeInTheDocument()
      }

      fireEvent.click(toggle)
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByText(expectedCopy)).toBeInTheDocument()
      const list = screen.getByRole('list', { name: 'Pending reports' })
      const row = within(list).getByRole('button', { name: /VOY-1728/ })
      expect(row).toHaveTextContent('ADR will be 0090.')
    },
  )

  it('expands full report details, navigates to the sender, and falls back for missing titles', async () => {
    api.listSessionPendingReports.mockResolvedValue([
      REPORT,
      { ...REPORT, reportId: 'report-2', sourceSessionTitle: null },
    ])
    renderWithQueryClient(
      <HivePendingReportsTray onOpenSession={onOpenSession} running={false} sessionId={QUEEN} />,
    )

    fireEvent.click(await screen.findByRole('button', { name: '2 pending FYI reports' }))
    const list = screen.getByRole('list', { name: 'Pending reports' })
    expect(within(list).getByRole('button', { name: /another Session/ })).toBeInTheDocument()

    const row = within(list).getByRole('button', { name: /VOY-1728/ })
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/Second line with details\./)).toBeInTheDocument()
    expect(screen.getByText('Read-only: it belongs to the sender')).toBeInTheDocument()
    const sent = screen.getByText(/^Sent/).querySelector('time')
    expect(sent).toHaveAttribute('dateTime', new Date(REPORT.createdAt).toISOString())

    fireEvent.click(screen.getByRole('button', { name: 'Open VOY-1728' }))
    expect(onOpenSession).toHaveBeenCalledWith(String(WORKER))
  })

  it('wakes an idle Session on click and surfaces refusals via toast', async () => {
    api.wakeSessionForPendingReports.mockResolvedValueOnce({
      status: 'refused',
      code: 'host_draining',
      reason: 'the Session Host is shutting down',
    })
    renderWithQueryClient(
      <HivePendingReportsTray onOpenSession={onOpenSession} running={false} sessionId={QUEEN} />,
    )

    const wakeButton = await screen.findByRole('button', { name: 'Wake to read' })
    fireEvent.click(wakeButton)

    await waitFor(() => expect(api.wakeSessionForPendingReports).toHaveBeenCalledWith(QUEEN))
    await waitFor(() =>
      expect(useUIStore.getState().toastMessage).toContain('the Session Host is shutting down'),
    )
  })

  it('disappears once reports are delivered and the queue query invalidates', async () => {
    const { client } = renderWithQueryClient(
      <HivePendingReportsTray onOpenSession={onOpenSession} running={false} sessionId={QUEEN} />,
    )
    await screen.findByRole('button', { name: '1 pending FYI report' })

    api.listSessionPendingReports.mockResolvedValue([])
    await act(() => client.invalidateQueries(sessionFollowUpQueueOptions(QUEEN)))

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /pending FYI/ })).not.toBeInTheDocument(),
    )
  })
})
