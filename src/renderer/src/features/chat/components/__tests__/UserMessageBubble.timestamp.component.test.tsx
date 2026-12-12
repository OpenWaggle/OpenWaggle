import type { UIMessage } from '@shared/types/chat-ui'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock('@/features/session-summary', () => ({
  SessionMessageImages: () => null,
  useSessionMessageImageResources: () => [],
}))

import { UserMessageBubble } from '../UserMessageBubble'

function prompt(createdAt: Date) {
  const message: UIMessage = {
    id: 'u1',
    role: 'user',
    parts: [{ type: 'text', content: 'Hi' }],
    createdAt,
  }
  return message
}

it('shows when the prompt was sent, with the exact time on hover', () => {
  const sentAt = new Date(Date.now() - 5 * 60_000)
  render(<UserMessageBubble message={prompt(sentAt)} />)

  const time = screen.getByText('5m ago')
  expect(time.tagName).toBe('TIME')
  expect(time).toHaveAttribute('dateTime', sentAt.toISOString())
  expect(time).toHaveAttribute('title', sentAt.toLocaleString())
})

it('keeps the time visible while the actions beside it fade until hover', () => {
  render(<UserMessageBubble message={prompt(new Date())} onBranchFromMessage={vi.fn()} />)

  expect(screen.getByTitle('Edit from here').closest('.opacity-0')).not.toBeNull()
  expect(screen.getByText('just now').closest('.opacity-0')).toBeNull()
})

it('shows no time for a message whose date is invalid', () => {
  const { container } = render(<UserMessageBubble message={prompt(new Date(Number.NaN))} />)

  expect(container.querySelector('time')).toBeNull()
})
