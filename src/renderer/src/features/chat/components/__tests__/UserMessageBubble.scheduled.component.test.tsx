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

import { UserMessageBubble } from '../UserMessageBubble'

const CREATED_AT = new Date(Date.UTC(2026, 9, 22, 7, 3))

function scheduledMessage(metadata: UIMessage['metadata']) {
  const message: UIMessage = {
    id: 'u-scheduled',
    role: 'user',
    parts: [{ type: 'text', content: 'Check the overnight CI runs' }],
    createdAt: CREATED_AT,
    ...(metadata === undefined ? {} : { metadata }),
  }
  return message
}

describe('UserMessageBubble Scheduled task provenance', () => {
  beforeEach(() => {
    mockSessionMessageImageResources.mockReturnValue([])
  })

  it('labels a Heartbeat delivery above the bubble with its task and time', () => {
    const { container } = render(
      <UserMessageBubble
        message={scheduledMessage({
          scheduledTask: { taskId: 'task-1', name: 'Morning triage', kind: 'heartbeat' },
        })}
      />,
    )

    expect(screen.getByText('Scheduled · Morning triage')).toBeInTheDocument()
    const line = container.querySelector('[data-scheduled-task-provenance]')
    expect(line).toHaveAttribute('data-scheduled-task-provenance', 'heartbeat')
    expect(line?.querySelector('time')).toHaveAttribute('dateTime', CREATED_AT.toISOString())
    expect(line?.querySelector('svg.lucide-heart-pulse')).toBeTruthy()
    expect(screen.getByText('Check the overnight CI runs')).toBeInTheDocument()
    // The provenance line carries the send time, so the bubble does not repeat it.
    expect(container.querySelectorAll('time')).toHaveLength(1)
  })

  it('marks a Launch schedule delivery with its calendar icon', () => {
    const { container } = render(
      <UserMessageBubble
        message={scheduledMessage({
          scheduledTask: { taskId: 'task-2', name: 'Weekly deps', kind: 'launch' },
        })}
      />,
    )

    expect(screen.getByText('Scheduled · Weekly deps')).toBeInTheDocument()
    expect(container.querySelector('svg.lucide-calendar-clock')).toBeTruthy()
  })

  it("labels a Change request watch's message as the Host's, with its request", () => {
    const { container } = render(
      <UserMessageBubble
        message={scheduledMessage({
          changeRequestWatch: {
            url: 'https://github.com/o/r/pull/12',
            number: 12,
            title: 'Fix CI',
          },
        })}
      />,
    )

    expect(screen.getByText('Watch · #12 Fix CI')).toBeInTheDocument()
    const line = container.querySelector('[data-change-request-watch-provenance]')
    expect(line?.querySelector('svg.lucide-eye')).toBeTruthy()
    expect(container.querySelectorAll('time')).toHaveLength(1)
  })

  // Failed against watchProvenance in ScheduledMessageProvenance.tsx, which wrote `#${origin.number}`.
  it("writes a GitLab watch's merge request with !", () => {
    render(
      <UserMessageBubble
        message={scheduledMessage({
          changeRequestWatch: {
            url: 'https://gitlab.com/acme/app/-/merge_requests/12',
            number: 12,
            title: 'Fix CI',
          },
        })}
      />,
    )

    expect(screen.getByText('Watch · !12 Fix CI')).toBeInTheDocument()
  })

  it('shows no provenance for a message a person typed', () => {
    const { container } = render(<UserMessageBubble message={scheduledMessage(undefined)} />)

    expect(container.querySelector('[data-scheduled-task-provenance]')).toBeNull()
    expect(screen.queryByText(/^Scheduled · /)).toBeNull()
  })
})
