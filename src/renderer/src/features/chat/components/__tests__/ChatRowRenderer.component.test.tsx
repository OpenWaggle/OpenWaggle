import { SessionBranchId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { WaggleAgentColor } from '@shared/types/waggle'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ChatRow, MessageChatRow } from '../../lib/types-chat-row'

vi.mock('@/features/waggle/components/TurnDivider', () => ({
  TurnDivider: ({
    turnNumber,
    agentLabel,
    agentModel,
  }: {
    turnNumber: number
    agentLabel: string
    agentColor: WaggleAgentColor
    agentModel?: string
  }) => (
    <div data-testid="turn-divider">
      Turn {turnNumber + 1}: {agentLabel}
      {agentModel ? ` · ${agentModel}` : ''}
    </div>
  ),
}))

vi.mock('../ChangedFilesCard', () => ({
  ChangedFilesCard: () => <div data-testid="changed-files-card" />,
}))

vi.mock('../MessageBubble', () => ({
  MessageBubble: ({
    message,
    run,
    waggle,
    presentation,
  }: {
    message: UIMessage
    run?: { readonly assistantModel?: string }
    waggle?: { agentLabel: string }
    presentation?: { readonly hideAgentLabel?: boolean }
  }) => (
    <div data-testid="message-bubble">
      <span>{message.id}</span>
      {!presentation?.hideAgentLabel && (waggle || run?.assistantModel) ? (
        <span data-testid="message-agent-label">
          {waggle?.agentLabel}
          {run?.assistantModel}
        </span>
      ) : null}
    </div>
  ),
}))

import { ChatRowRenderer } from '../ChatRowRenderer'

function assistantMessage(id: string) {
  return {
    id,
    role: 'assistant',
    parts: [{ type: 'text', content: id }],
  } satisfies UIMessage
}

function messageRow(message: UIMessage) {
  return {
    type: 'message',
    message,
    isStreaming: false,
    isRunActive: false,
    showTurnDivider: false,
    assistantModel: SupportedModelId('openai/gpt-5.5'),
    waggle: { agentLabel: 'Architect', agentColor: 'blue' },
    waggleMeta: {
      agentIndex: 0,
      agentLabel: 'Architect',
      agentColor: 'blue',
      agentModel: SupportedModelId('openai/gpt-5.5'),
      turnNumber: 0,
      sessionId: 'session-1',
    },
  } satisfies MessageChatRow
}

describe('ChatRowRenderer', () => {
  /*
   * QA of #663 (Q5): the Host's record of a Run the Session Host lost while the app stayed open
   * keeps the Host's wording, and stays dismissable; the window's own record has nothing to dismiss.
   */
  it.each([
    ["the Host's record", {}, true],
    ["the window's own record", { windowRecord: true as const }, false],
  ])(
    'says the Session Host stopped on %s of a Run lost with the Host',
    (_label, record, dismissable) => {
      const row: ChatRow = {
        type: 'interrupted-run',
        runId: 'run-1',
        branchId: SessionBranchId('branch-main'),
        runMode: 'classic',
        model: SupportedModelId('openai/gpt-5.5'),
        interruptedAt: Date.now(),
        hostStopped: true,
        ...record,
      }

      render(<ChatRowRenderer row={row} onDismissInterruptedRun={vi.fn()} />)

      expect(screen.getByText('The Session Host stopped before this run finished.')).toBeVisible()
      expect(screen.queryByRole('button', { name: /dismiss/i }) !== null).toBe(dismissable)
    },
  )

  it('keeps a settled changed-files card visible while a later run is active', () => {
    const row = { ...messageRow(assistantMessage('assistant-1')), isRunActive: true }
    const turn = {
      turnId: 'turn-1',
      turnIndex: 1,
      createdAt: 1,
      insertions: 2,
      deletions: 1,
      anchorNodeId: 'assistant-1',
    }
    const extensions = { registry: null, projectPaths: [] }

    render(
      <ChatRowRenderer
        row={row}
        context={{
          runtime: { sessionId: SessionId('session-1'), extensions },
          extensions,
          turnsByAnchorNodeId: new Map([['assistant-1', turn]]),
          actions: { onOpenTurnDiff: vi.fn() },
          onDismissError: vi.fn(),
        }}
      />,
    )

    expect(screen.getByTestId('changed-files-card')).toBeVisible()
  })

  it('shows agent and model once for a grouped waggle turn', () => {
    const row: ChatRow = {
      type: 'waggle-turn',
      id: 'waggle-turn:session-1:0:0:assistant-1',
      agentColor: 'blue',
      turnDividerProps: {
        turnNumber: 0,
        agentLabel: 'Architect',
        agentColor: 'blue',
        agentModel: SupportedModelId('openai/gpt-5.5'),
      },
      messages: [
        messageRow(assistantMessage('assistant-1')),
        messageRow(assistantMessage('tool-1')),
      ],
    }

    render(
      <ChatRowRenderer row={row} sessionId={SessionId('session-1')} onDismissError={vi.fn()} />,
    )

    expect(screen.getByTestId('turn-divider')).toHaveTextContent('Turn 1: Architect')
    expect(screen.getByTestId('turn-divider')).toHaveTextContent('openai/gpt-5.5')
    expect(screen.getAllByTestId('message-bubble')).toHaveLength(2)
    expect(screen.queryByTestId('message-agent-label')).toBeNull()
  })
})
