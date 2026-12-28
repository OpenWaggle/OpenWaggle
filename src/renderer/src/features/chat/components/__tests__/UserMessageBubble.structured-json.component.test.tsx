import type { UIMessage } from '@shared/types/chat-ui'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockCopyToClipboard = vi.fn()
const mockOpenWorkspaceFile = vi.fn()
const mockSessionMessageImageResources = vi.fn()

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    copyToClipboard: (...args: unknown[]) => mockCopyToClipboard(...args),
  },
}))

vi.mock('@/features/workspace-files/hooks', () => ({
  useOpenWorkspaceFile: () => mockOpenWorkspaceFile,
}))

vi.mock('@/features/session-summary', () => ({
  SessionMessageImages: () => <div data-testid="session-message-images" />,
  useSessionMessageImageResources: (...args: unknown[]) =>
    mockSessionMessageImageResources(...args),
}))

import { UserMessageBubble } from '../UserMessageBubble'

function createUserMessage(id: string, text: string) {
  return { id, role: 'user', parts: [{ type: 'text', content: text }] } satisfies UIMessage
}

describe('UserMessageBubble structured JSON and prose folding', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSessionMessageImageResources.mockReturnValue([])
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders small standalone JSON expanded in Source mode and lets users switch to Tree', async () => {
    const message = createUserMessage('u-small', '{"status":429,"provider":"anthropic"}')
    render(<UserMessageBubble message={message} />)

    expect(await screen.findByText('JSON')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Source' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/429/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Tree' }))
    expect(screen.getByRole('button', { name: 'Tree' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('status')).toBeInTheDocument()
  })

  it('renders prose + embedded JSON collapsed by default, expands into Tree, and copies exact raw text', async () => {
    const payload = {
      instructions: 'Read the issue and propose a plan.',
      context: [
        [
          'discussion',
          JSON.stringify({
            number: 767,
            body: 'First paragraph\n\nSecond paragraph',
          }),
        ],
      ],
    }
    const raw = `Source task in a new worktree.\n${JSON.stringify(payload)}`
    const message = createUserMessage('u-src', raw)

    render(<UserMessageBubble message={message} />)

    expect(screen.getByText('Source task in a new worktree.')).toBeInTheDocument()
    const expandButton = await screen.findByRole('button', { name: 'Expand' })
    expect(expandButton).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(expandButton)
    expect(screen.getByRole('button', { name: 'Tree' })).toHaveAttribute('aria-pressed', 'true')

    // Expand context -> [0] -> [1] (embedded JSON) -> body (multiline string)
    fireEvent.click(screen.getByRole('button', { name: 'Expand [0]' }))
    expect(screen.getByText('embedded JSON')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Expand [1]' }))
    expect(screen.getByText('3 lines')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Expand body' }))
    expect(screen.getByText(/Second paragraph/)).toBeInTheDocument()

    // Copy message still copies exact untouched raw text
    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
    expect(mockCopyToClipboard).toHaveBeenCalledWith(raw)
  })

  it('folds tall non-JSON prose via ResizeObserver and expands on Show more', () => {
    class MockResizeObserver {
      private readonly callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      observe(target: Element) {
        this.callback(
          [
            {
              target,
              borderBoxSize: [{ blockSize: 500, inlineSize: 400 }],
              contentBoxSize: [{ blockSize: 500, inlineSize: 400 }],
              devicePixelContentBoxSize: [{ blockSize: 500, inlineSize: 400 }],
              contentRect: target.getBoundingClientRect(),
            },
          ],
          this,
        )
      }
      unobserve() {}
      disconnect() {}
    }

    vi.stubGlobal('ResizeObserver', MockResizeObserver)

    const message = createUserMessage('u-tall', 'Long prose '.repeat(80))
    render(<UserMessageBubble message={message} />)

    const showMore = screen.getByRole('button', { name: 'Show more' })
    expect(showMore).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(showMore)
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })
})
