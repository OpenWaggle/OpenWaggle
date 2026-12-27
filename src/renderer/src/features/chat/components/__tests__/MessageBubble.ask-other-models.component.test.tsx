import { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/shared/lib/ipc', () => ({ api: { copyToClipboard: vi.fn() } }))
vi.mock('@/features/workspace-files/hooks', () => ({ useOpenWorkspaceFile: () => vi.fn() }))
vi.mock('@/features/session-summary', () => ({
  SessionMessageImages: () => null,
  useSessionMessageImageResources: () => [],
}))

import { ATTACHMENT_TEXT_PREFIX } from '@/features/chat/lib/useAgentChat.utils'
import { MessageBubble } from '../MessageBubble'

const RUNTIME = {
  sessionId: SessionId('session-1'),
  extensions: { registry: null, projectPaths: [] },
}
const WAIT_FOR_THE_RUN = 'Wait for the current run to finish'
const CARRIES_FILES = 'That message carries files, which another model cannot be sent yet.'

function userMessage(metadata?: UIMessage['metadata']) {
  const message: UIMessage = {
    id: 'u1',
    role: 'user',
    parts: [{ type: 'text', content: 'Rename the helper.' }],
    ...(metadata === undefined ? {} : { metadata }),
  }
  return message
}

describe('Ask other models on a message of the person', () => {
  const onAskOtherModels = vi.fn()
  beforeEach(() => onAskOtherModels.mockReset())

  it('sits next to Fork, and asks about the message it is on', () => {
    render(
      <MessageBubble
        message={userMessage()}
        runtime={RUNTIME}
        actions={{
          onBranchFromMessage: vi.fn(),
          onForkFromMessage: vi.fn(),
          onAskOtherModels,
        }}
      />,
    )

    const buttons = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))
    expect(buttons).toEqual([
      'Edit from here',
      'Fork from here',
      'Ask other models',
      'Copy message',
    ])
    const ask = screen.getByRole('button', { name: 'Ask other models' })
    expect(ask).toBeEnabled()
    expect(ask).toHaveAttribute('title', 'Ask other models')

    fireEvent.click(ask)

    expect(onAskOtherModels).toHaveBeenCalledExactlyOnceWith('u1')
  })

  it('is not there for a Session that does not offer it', () => {
    render(
      <MessageBubble
        message={userMessage()}
        runtime={RUNTIME}
        actions={{ onBranchFromMessage: vi.fn(), onForkFromMessage: vi.fn() }}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Ask other models' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Fork from here' })).toBeInTheDocument()
  })

  it('is offered to a Chat, which has no Fork', () => {
    render(
      <MessageBubble
        message={userMessage()}
        runtime={RUNTIME}
        actions={{ onBranchFromMessage: vi.fn(), onAskOtherModels }}
      />,
    )

    expect(screen.getByRole('button', { name: 'Ask other models' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Fork from here' })).toBeNull()
  })

  it('stays, disabled, with its reason, while a Run is in progress, when Edit and Fork are gone', () => {
    render(
      <MessageBubble
        message={userMessage()}
        runtime={RUNTIME}
        run={{ isRunActive: true }}
        actions={{
          onBranchFromMessage: vi.fn(),
          onForkFromMessage: vi.fn(),
          onAskOtherModels,
        }}
      />,
    )

    const ask = screen.getByRole('button', { name: 'Ask other models' })
    expect(ask).toBeDisabled()
    expect(ask).toHaveAttribute('aria-description', WAIT_FOR_THE_RUN)
    expect(screen.queryByRole('button', { name: 'Edit from here' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Fork from here' })).toBeNull()

    fireEvent.click(ask)
    expect(onAskOtherModels).not.toHaveBeenCalled()
  })

  it('stays, disabled, with the Host’s reason, on a message that carries a file', () => {
    const message: UIMessage = {
      id: 'u2',
      role: 'user',
      parts: [
        { type: 'text', content: 'Rename the helper.' },
        { type: 'text', content: `${ATTACHMENT_TEXT_PREFIX}notes.md\nbody` },
      ],
    }
    render(<MessageBubble message={message} runtime={RUNTIME} actions={{ onAskOtherModels }} />)

    const ask = screen.getByRole('button', { name: 'Ask other models' })
    expect(ask).toBeDisabled()
    expect(ask).toHaveAttribute('aria-description', CARRIES_FILES)

    fireEvent.click(ask)
    expect(onAskOtherModels).not.toHaveBeenCalled()
  })

  it('gives the file reason before the wait for a Run, as that one does not pass', () => {
    const message: UIMessage = {
      id: 'u3',
      role: 'user',
      parts: [
        { type: 'text', content: 'Look at this.' },
        { type: 'image', source: { value: 'blob:shot' }, name: 'shot.png' },
      ],
    }
    render(
      <MessageBubble
        message={message}
        runtime={RUNTIME}
        run={{ isRunActive: true }}
        actions={{ onAskOtherModels }}
      />,
    )

    expect(screen.getByRole('button', { name: 'Ask other models' })).toHaveAttribute(
      'aria-description',
      CARRIES_FILES,
    )
  })

  it('waits too while the Host holds the Session for a Run it is settling', () => {
    render(
      <MessageBubble
        message={userMessage()}
        runtime={RUNTIME}
        actions={{ copiesBlocked: true, onAskOtherModels }}
      />,
    )

    expect(screen.getByRole('button', { name: 'Ask other models' })).toBeDisabled()
  })

  it('is not offered on a steer the agent has not read yet', () => {
    render(
      <MessageBubble
        message={userMessage({ steerDelivery: 'sending' })}
        runtime={RUNTIME}
        actions={{ onAskOtherModels }}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Ask other models' })).toBeNull()
  })

  it('is not offered on the Host’s Hive wake notice', () => {
    render(
      <MessageBubble
        message={userMessage({ hiveWake: true })}
        runtime={RUNTIME}
        actions={{ onAskOtherModels }}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Ask other models' })).toBeNull()
  })
})
