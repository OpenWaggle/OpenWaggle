import type { UIMessage } from '@shared/types/chat-ui'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock('@/features/session-summary', () => ({
  SessionMessageImages: () => null,
  useSessionMessageImageResources: () => [],
}))

import { UserMessageBubble } from '../UserMessageBubble'

it('shows when the prompt was sent, with the exact time on hover', () => {
  const sentAt = new Date(Date.now() - 5 * 60_000)
  const message: UIMessage = {
    id: 'u1',
    role: 'user',
    parts: [{ type: 'text', content: 'Hi' }],
    createdAt: sentAt,
  }
  render(<UserMessageBubble message={message} />)

  const time = screen.getByText('5m ago')
  expect(time.tagName).toBe('TIME')
  expect(time).toHaveAttribute('dateTime', sentAt.toISOString())
  expect(time).toHaveAttribute('title', sentAt.toLocaleString())
})
