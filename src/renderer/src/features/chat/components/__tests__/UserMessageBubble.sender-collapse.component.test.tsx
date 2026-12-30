import type { MessageSenderOrigin } from '@shared/types/agent'
import type { UIMessage } from '@shared/types/chat-ui'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockCopyToClipboard = vi.fn()

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    copyToClipboard: (...args: unknown[]) => mockCopyToClipboard(...args),
  },
}))

vi.mock('@/features/workspace-files/hooks', () => ({
  useOpenWorkspaceFile: () => vi.fn(),
}))

vi.mock('@/features/session-summary', () => ({
  SessionMessageImages: () => null,
  useSessionMessageImageResources: () => [],
}))

import { UserMessageBubble } from '../UserMessageBubble'

const LONG_PROMPT =
  'Follow-up PR to PR 806 and PR 808: ensure long user messages collapse to a compact single-line header bar with a pinned toggle when expanded and bounded scrolling for readability. Keep ordinary desktop composer prompts free of any sender chip while clearly attributing prompts from Workers, the Hive Queen, CLI sessions, named CLI profiles, and MCP clients.'

function messageWith(content: string, sender?: MessageSenderOrigin, id = 'u-origin') {
  const message: UIMessage = {
    id,
    role: 'user',
    parts: [{ type: 'text', content }],
    ...(sender ? { metadata: { sender } } : {}),
  }
  return message
}

describe('UserMessageBubble sender chips and collapse', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ['queen', { kind: 'queen', sessionId: 'root-1' }, 'Queen'],
    [
      'named worker',
      { kind: 'worker', label: 'api-refactor', sessionId: 'w-1' },
      'Worker · api-refactor',
    ],
    ['unnamed worker', { kind: 'worker', sessionId: 'w-2' }, 'Worker'],
    [
      'named session',
      { kind: 'session', label: 'Release prep', sessionId: 's-1' },
      'Session · Release prep',
    ],
    ['unnamed session', { kind: 'session', sessionId: 's-2' }, 'Another session'],
    ['cli', { kind: 'cli' }, 'CLI'],
    ['named cli profile', { kind: 'cli-profile', label: 'ci-bot' }, 'CLI · ci-bot'],
    ['unnamed cli profile', { kind: 'cli-profile' }, 'CLI profile'],
    ['mcp', { kind: 'mcp' }, 'MCP'],
  ] as const satisfies readonly (readonly [string, MessageSenderOrigin, string])[])(
    'shows the origin chip for %s on short messages',
    (_name, sender, expectedLabel) => {
      const { container } = render(
        <UserMessageBubble message={messageWith('Run typecheck please', sender)} />,
      )

      expect(screen.getByText(expectedLabel)).toBeInTheDocument()
      expect(container.querySelector('[data-message-sender-origin]')).toHaveAttribute(
        'data-message-sender-origin',
        sender.kind,
      )
      expect(container.querySelector('[data-user-message-collapse-toggle]')).toBeNull()
    },
  )

  it('omits any sender chip for desktop user messages while still collapsing long prompts', () => {
    const { container } = render(<UserMessageBubble message={messageWith(LONG_PROMPT)} />)

    expect(container.querySelector('[data-message-sender-origin]')).toBeNull()
    const toggle = container.querySelector('[data-user-message-collapse-toggle="true"]')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    // Copy copies full raw text even while collapsed.
    fireEvent.click(screen.getByTitle('Copy message'))
    expect(mockCopyToClipboard).toHaveBeenCalledWith(LONG_PROMPT)
  })

  it('renders a long Worker prompt collapsed with its chip and toggles bounded vs full height', () => {
    const sender: MessageSenderOrigin = {
      kind: 'worker',
      label: 'api-refactor',
      sessionId: 'w-1',
    }
    const { container } = render(<UserMessageBubble message={messageWith(LONG_PROMPT, sender)} />)

    expect(screen.getByText('Worker · api-refactor')).toBeInTheDocument()
    const toggle = container.querySelector('[data-user-message-collapse-toggle="true"]')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    if (toggle) fireEvent.click(toggle)
    expect(container.querySelector('[data-user-message-scroll-body]')).toHaveAttribute(
      'data-user-message-scroll-body',
      'bounded',
    )
    expect(screen.getByText('Worker · api-refactor')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Expand full height' }))
    expect(container.querySelector('[data-user-message-scroll-body]')).toHaveAttribute(
      'data-user-message-scroll-body',
      'full',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Fit to scroll box' }))
    expect(container.querySelector('[data-user-message-scroll-body]')).toHaveAttribute(
      'data-user-message-scroll-body',
      'bounded',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Collapse message' }))
    expect(container.querySelector('[data-user-message-scroll-body]')).toBeNull()
  })

  // Regression: viewport remount when branch id hydrates must not snap an expanded prompt shut.
  it('preserves expanded and full-height state across remount for the same message node', () => {
    const message = messageWith(LONG_PROMPT, { kind: 'queen', sessionId: 'q-1' }, 'u-remount')
    const first = render(<UserMessageBubble message={message} />)
    const toggle = first.container.querySelector('[data-user-message-collapse-toggle="true"]')
    if (toggle) fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('button', { name: 'Expand full height' }))
    first.unmount()

    const second = render(<UserMessageBubble message={message} />)
    expect(second.container.querySelector('[data-user-message-scroll-body]')).toHaveAttribute(
      'data-user-message-scroll-body',
      'full',
    )
  })
})
