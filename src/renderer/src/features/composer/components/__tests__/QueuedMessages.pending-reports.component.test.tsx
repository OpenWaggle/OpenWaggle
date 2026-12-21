import { SessionId } from '@shared/types/brand'
import { screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const SESSION = SessionId('session-queen')

const api = vi.hoisted(() => ({
  querySessionControl: vi.fn(),
  mutateSessionControl: vi.fn(),
  listSessionPendingReports: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api }))

import { QueuedMessages } from '../QueuedMessages'

function emptyQueueList() {
  return {
    contractVersion: 2,
    requestId: 'query',
    outcome: {
      operation: 'queue-list',
      sessionId: SESSION,
      queueState: 'running',
      queueRevision: 0,
      activeRunId: null,
      items: [],
      omittedBodyCount: 0,
    },
  }
}

// Regression (ADR 0059 amendment): pending reports moved from the composer dock into the Hive
// panel's pinned bottom tray so passive FYI notes never look like stuck user messages.
describe('QueuedMessages leaves pending reports out of the composer', () => {
  beforeEach(() => {
    api.mutateSessionControl.mockReset()
    api.querySessionControl.mockReset().mockResolvedValue(emptyQueueList())
    api.listSessionPendingReports.mockReset().mockResolvedValue([
      {
        reportId: 'report-1',
        sourceSessionId: SessionId('session-worker'),
        sourceSessionTitle: 'VOY-1728',
        content: 'Passive FYI progress note.',
        createdAt: Date.UTC(2026, 11, 21, 11, 44),
      },
    ])
  })

  it('does not mount pending reports in the composer dock', async () => {
    renderWithQueryClient(
      <QueuedMessages
        sessionId={SESSION}
        onSteer={vi.fn()}
        isStreaming={false}
        onToast={vi.fn()}
      />,
    )

    await waitFor(() => expect(api.querySessionControl).toHaveBeenCalled())
    expect(screen.queryByRole('list', { name: 'Pending reports' })).not.toBeInTheDocument()
    expect(api.listSessionPendingReports).not.toHaveBeenCalled()
  })
})
