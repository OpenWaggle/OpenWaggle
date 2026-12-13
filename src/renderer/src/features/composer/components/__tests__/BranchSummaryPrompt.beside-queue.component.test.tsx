import { SessionId, SessionNodeId } from '@shared/types/brand'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useBranchSummaryStore } from '@/features/chat/state'
import { createDockedCards, DockedCardsContext } from '@/shared/hooks/docked-cards'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import { useDockedCardFold } from '@/shared/hooks/useDockedCardFold'
import { Button } from '@/shared/ui/Button'
import { BranchSummaryPrompt } from '../BranchSummaryPrompt'

/*
 * `docs/specs/session-pop-out.md`, "The chat surface at small sizes": in a short chat one docked
 * card is open at a time. Writing custom instructions or summarizing, the branch summary stayed
 * open beside an opened queue, which overflowed the dock and hid the card's heading.
 */
function Queue() {
  const cardRef = useRef<HTMLDivElement>(null)
  const fold = useDockedCardFold(cardRef, null, 'queue')
  return (
    <div ref={cardRef}>
      {fold.folded ? (
        <Button onClick={fold.open}>Show queued messages</Button>
      ) : (
        <Button onClick={() => fold.fold()}>Hide queued messages</Button>
      )}
    </div>
  )
}

function Dock() {
  const [cards] = useState(createDockedCards)
  return (
    <ChatSurfaceSizeContext value={{ narrow: true, short: true }}>
      <DockedCardsContext value={cards}>
        <BranchSummaryPrompt
          onNoSummary={vi.fn()}
          onSummarize={vi.fn()}
          onCustomSummary={vi.fn()}
          onCancel={vi.fn()}
        />
        <Queue />
      </DockedCardsContext>
    </ChatSurfaceSizeContext>
  )
}

function openPrompt() {
  useBranchSummaryStore.getState().openPrompt({
    sessionId: SessionId('session-1'),
    projectPath: null,
    sourceNodeId: SessionNodeId('node-1'),
    restoreSelection: { branchId: null, nodeId: null },
    previousComposerText: 'existing prompt',
    draftComposerText: 'branch prompt',
  })
}

const button = (name: string) => screen.queryByRole('button', { name })
const CUSTOM_COPY = 'Write custom summary instructions in the composer, then press Send.'

describe('the branch summary beside the queue in a short chat', () => {
  beforeEach(() => {
    useBranchSummaryStore.setState(useBranchSummaryStore.getInitialState())
    openPrompt()
  })

  it('folds to its line while it waits for custom instructions as the queue opens, and opens again', () => {
    render(<Dock />)
    fireEvent.click(screen.getByRole('button', { name: 'Show branch summary choices' }))
    act(() => useBranchSummaryStore.getState().startCustomPrompt('branch prompt'))
    expect(button('No summary')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))

    expect(button('No summary')).toBeNull()
    expect(screen.getByRole('group', { name: `Branch summary. ${CUSTOM_COPY}` })).toBeTruthy()
    expect(button('Hide queued messages')).not.toBeNull()
    // Its chevron alone, as beside Summarize: the words took the room of what it waits for.
    expect(button('Show branch summary')?.textContent).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Show branch summary' }))

    expect(button('No summary')).not.toBeNull()
    expect(button('Hide branch summary')).not.toBeNull()
    expect(button('Show queued messages')).not.toBeNull()
  })

  it('stays its line as it summarizes from that line, with no decision on it', () => {
    render(<Dock />)

    act(() => useBranchSummaryStore.getState().startSummarizing())

    const line = screen.getByRole('group', { name: /^Branch summary\. Summarizing/ })
    expect(line.querySelector('.animate-spin')).not.toBeNull()
    expect(button('Summarize')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
    expect(button('Show branch summary')).not.toBeNull()
  })

  // Opened as it summarizes, the card has no decisions: its fold toggle is alone in their row.
  it('opens as it summarizes with its fold toggle, which folds it again', () => {
    render(<Dock />)
    act(() => useBranchSummaryStore.getState().startSummarizing())

    fireEvent.click(screen.getByRole('button', { name: 'Show branch summary' }))

    expect(screen.getByText(/^Summarizing the abandoned branch/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Hide branch summary' }))
    expect(button('Show branch summary')).not.toBeNull()
  })
})
