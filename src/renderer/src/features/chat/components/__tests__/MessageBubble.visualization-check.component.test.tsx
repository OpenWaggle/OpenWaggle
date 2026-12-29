import { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockSessionMessageImageResources = vi.fn()

vi.mock('@/shared/lib/ipc', () => ({ api: { copyToClipboard: vi.fn() } }))
vi.mock('@/features/workspace-files/hooks', () => ({ useOpenWorkspaceFile: () => vi.fn() }))
vi.mock('@/features/session-summary', () => ({
  SessionMessageImages: () => null,
  useSessionMessageImageResources: (...args: unknown[]) =>
    mockSessionMessageImageResources(...args),
}))

import { MessageBubble } from '../MessageBubble'

const CREATED_AT = new Date(Date.UTC(2026, 11, 29, 12, 31))
const RUNTIME = {
  sessionId: SessionId('session-viz'),
  extensions: { registry: null, projectPaths: [] },
}
const FAILURE_RECORD = '<visualization-check-data>{"errors":[]}</visualization-check-data>'

function checkRow(sources: { sourcePath: string; title?: string }[]) {
  const message: UIMessage = {
    id: 'u-row',
    role: 'user',
    parts: [{ type: 'text', content: `Visualization check failed\n\n${FAILURE_RECORD}` }],
    createdAt: CREATED_AT,
    metadata: { visualizationCheck: { sources } },
  }
  return message
}

describe('MessageBubble Visualization check notice', () => {
  beforeEach(() => {
    mockSessionMessageImageResources.mockReturnValue([])
  })

  it('shows a short automatic notice, not the failure record, and offers no user actions', () => {
    const { container } = render(
      <MessageBubble
        message={checkRow([{ sourcePath: '/work/chart.html', title: 'Revenue chart' }])}
        runtime={RUNTIME}
        actions={{ onBranchFromMessage: vi.fn(), onForkFromMessage: vi.fn() }}
      />,
    )

    expect(screen.getByText('Visualization check failed: Revenue chart')).toBeInTheDocument()
    expect(container.querySelector('[data-visualization-check-notice] time')).toHaveAttribute(
      'dateTime',
      CREATED_AT.toISOString(),
    )
    expect(container.textContent).not.toContain('visualization-check-data')
    expect(screen.queryByRole('button', { name: 'Edit from here' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy message' })).toBeNull()
  })

  it('names a source with no title by its path', () => {
    render(
      <MessageBubble message={checkRow([{ sourcePath: '/work/chart.html' }])} runtime={RUNTIME} />,
    )

    expect(screen.getByText('Visualization check failed: /work/chart.html')).toBeInTheDocument()
  })
})
