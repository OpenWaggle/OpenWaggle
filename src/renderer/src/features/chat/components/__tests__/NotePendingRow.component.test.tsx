import { SAVE_NOTE_TOOL_NAME } from '@shared/constants/memory'
import { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import { act, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useAgentLoopEventStore } from '@/features/chat/state/agent-loop-event-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ToolCallRouter } from '../ToolCallRouter'

type ToolCallPart = Extract<UIMessage['parts'][number], { type: 'tool-call' }>

const SESSION = SessionId('chat-current')

/** A save_note call the Run is still making: no result yet, maybe waiting on its approval. */
function renderRunningSave(args: {
  readonly text?: string
  readonly replaces?: readonly string[]
}) {
  const part: ToolCallPart = {
    type: 'tool-call',
    id: 'tc-running',
    name: SAVE_NOTE_TOOL_NAME,
    arguments: JSON.stringify(args),
    state: 'input-complete',
  }
  return renderWithQueryClient(
    <ToolCallRouter part={part} toolResults={new Map()} sessionId={SESSION} isStreaming />,
  )
}

/** The note approval the Host raises while a save waits on the user. */
function raiseNoteApproval(change: 'save' | 'remove') {
  useAgentLoopEventStore.getState().applyEvent(SESSION, {
    type: 'agent_interaction_request',
    timestamp: 1,
    interaction: {
      interactionId: `approve-${change}`,
      sessionId: SESSION,
      runId: 'run-1',
      source: 'pi-ui',
      createdAt: 1,
      kind: 'confirm',
      title: 'Save this note?',
      message: 'Booking QX7K2P',
      purpose: 'user-input',
      note: { change, text: 'Booking QX7K2P', reason: 'This turn read a web page.' },
    },
  })
}

beforeEach(() => useAgentLoopEventStore.getState().clearSession(SESSION))

describe('save_note rows still running (Memory)', () => {
  it('says in plain words that it is saving a note', () => {
    const { container } = renderRunningSave({ text: 'Booking QX7K2P' })

    expect(screen.getByRole('status')).toHaveTextContent('Saving a note…')
    expect(screen.queryByText(/save_note/)).toBeNull()
    expect(container.querySelector('[data-memory-icon]')?.getAttribute('data-memory-icon')).toBe(
      'waiting',
    )
  })

  it('says it waits for the user while its approval is open, and saves on after', () => {
    renderRunningSave({ text: 'Booking QX7K2P' })
    act(() => raiseNoteApproval('save'))

    expect(screen.getByRole('status')).toHaveTextContent('Saving a note · waiting for you')

    act(() =>
      useAgentLoopEventStore.getState().applyEvent(SESSION, {
        type: 'agent_interaction_resolved',
        timestamp: 2,
        runId: 'run-1',
        interactionId: 'approve-save',
        kind: 'confirm',
        status: 'resolved',
      }),
    )
    expect(screen.getByRole('status')).toHaveTextContent('Saving a note…')
  })

  it('names a correction and a removal, and waits only on an approval of its kind', () => {
    const correction = renderRunningSave({ text: 'Answers in Spanish', replaces: ['n_en'] })
    expect(screen.getByRole('status')).toHaveTextContent('Updating a note…')
    correction.unmount()

    renderRunningSave({ replaces: ['n_en'] })
    act(() => raiseNoteApproval('save'))
    expect(screen.getByRole('status')).toHaveTextContent('Removing notes…')
    act(() => raiseNoteApproval('remove'))
    expect(screen.getByRole('status')).toHaveTextContent('Removing notes · waiting for you')
  })
})
