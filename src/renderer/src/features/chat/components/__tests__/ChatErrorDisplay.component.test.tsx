import { fireEvent, render, screen } from '@testing-library/react'
import { SESSION_HOST_SEND_NOT_SENT_MESSAGE } from '@shared/domain/session-host-unreachable'
import { workspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import { describe, expect, it, vi } from 'vitest'
import { ChatDisplayPathProvider } from '../ChatDisplayPathContext'
import { ChatErrorDisplay } from '../ChatErrorDisplay'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    copyToClipboard: vi.fn(),
    openLogsDir: vi.fn(async () => undefined),
  },
}))

describe('ChatErrorDisplay', () => {
  it('shows raw transport error details without the renderer-created stack', () => {
    render(
      <ChatErrorDisplay
        error={new Error('Something went wrong')}
        lastUserMessage="Draft a one-page summary"
        dismissedError={null}
        sessionId={null}
        onDismiss={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /show details/i }))

    expect(screen.getByText('Raw: Something went wrong')).toBeInTheDocument()
    expect(screen.queryByText(/at .*ChatErrorDisplay/)).not.toBeInTheDocument()
  })

  it('keeps the worktree path a preparation mismatch names, and offers no Retry', () => {
    const worktree = '/Users/me/.openwaggle/worktrees/repo/abc-123'
    const message = `This worktree no longer matches its saved preparation: ${worktree} is a different folder from the one that was prepared. If the original folder still exists somewhere else, put it back at that path in place of this one.`
    const onRetry = vi.fn()
    render(
      <ChatDisplayPathProvider
        projectPath="/Users/me/repo"
        worktreePath={worktree}
        workingPath={worktree}
      >
        <ChatErrorDisplay
          error={new Error(`Error: ${message}`)}
          lastUserMessage="continue"
          dismissedError={null}
          sessionId={null}
          onDismiss={vi.fn()}
          onRetry={onRetry}
        />
      </ChatDisplayPathProvider>,
    )

    expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument()
  })

  /*
   * QA round 17: a run whose worktree's setup needs review showed "Something went wrong" under the
   * launch card. The card now says what the setup needs, in Workspace setup's own words.
   */
  it('says what a blocked Workspace setup needs, in place of Something went wrong', () => {
    const message = workspaceSetupBlockedMessage('review-required')
    render(
      <ChatErrorDisplay
        error={new Error(`Error: ${message}`)}
        lastUserMessage="continue"
        dismissedError={null}
        sessionId={null}
        onDismiss={vi.fn()}
        onRetry={vi.fn()}
      />,
    )

    expect(screen.getByText(message)).toBeInTheDocument()
    expect(message).toBe(
      'Workspace setup needs you to check it before it runs. Open Workspace setup in Project Actions or Session Summary and choose "Check the setup" or "Continue anyway".',
    )
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument()
  })

  /*
   * QA round 5 of #599: a send to an unreachable Host waited 15 minutes with no word. It now fails
   * after 30 s; the card says the message was not sent, and no Retry sends the text the composer
   * holds again.
   */
  it('says a send that could not reach the Session Host was not sent, and offers no Retry', () => {
    render(
      <ChatErrorDisplay
        error={
          new Error(
            `Error invoking remote method 'agent:send-message': GuiSessionMessageNotSentError: ${SESSION_HOST_SEND_NOT_SENT_MESSAGE}`,
          )
        }
        lastUserMessage="continue"
        dismissedError={null}
        sessionId={null}
        onDismiss={vi.fn()}
        onRetry={vi.fn()}
      />,
    )

    expect(screen.getByText(SESSION_HOST_SEND_NOT_SENT_MESSAGE)).toBeInTheDocument()
    expect(screen.getByText(/Your message is back in the composer/)).toBeInTheDocument()
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument()
  })
})
