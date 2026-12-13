import { SessionId, SessionNodeId } from '@shared/types/brand'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useBranchSummaryStore } from '@/features/chat/state'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import { BranchSummaryPrompt } from '../BranchSummaryPrompt'

/*
 * `docs/specs/session-pop-out.md`, "The chat surface at small sizes": in a short chat the branch
 * summary choices start as one line with Summarize and the fold toggle.
 */
function renderInShortChat() {
  useBranchSummaryStore.getState().openPrompt({
    sessionId: SessionId('session-1'),
    projectPath: null,
    sourceNodeId: SessionNodeId('node-1'),
    restoreSelection: { branchId: null, nodeId: null },
    previousComposerText: 'existing prompt',
    draftComposerText: 'branch prompt',
  })
  const onSummarize = vi.fn()
  render(
    <ChatSurfaceSizeContext value={{ narrow: true, short: true }}>
      <BranchSummaryPrompt
        onNoSummary={vi.fn()}
        onSummarize={onSummarize}
        onCustomSummary={vi.fn()}
        onCancel={vi.fn()}
      />
    </ChatSurfaceSizeContext>,
  )
  return { onSummarize }
}

describe('the branch summary choices in a short chat', () => {
  beforeEach(() => {
    useBranchSummaryStore.setState(useBranchSummaryStore.getInitialState())
  })

  // Summarize took the place of the button just clicked.
  it('open with the fold toggle last in the row, where the line had it', () => {
    renderInShortChat()

    fireEvent.click(screen.getByRole('button', { name: 'Show branch summary choices' }))

    const hide = screen.getByRole('button', { name: 'Hide branch summary choices' })
    const row = hide.closest('[data-docked-actions]')
    expect(row?.lastElementChild?.contains(hide)).toBe(true)
    expect(screen.getByRole('button', { name: 'Summarize' }).closest('[data-docked-actions]')).toBe(
      row,
    )
    expect(document.activeElement).toHaveTextContent('Branch summary')
  })

  // An opened card had no way to fold again.
  it('fold again on Hide', () => {
    renderInShortChat()
    fireEvent.click(screen.getByRole('button', { name: 'Show branch summary choices' }))

    fireEvent.click(screen.getByRole('button', { name: 'Hide branch summary choices' }))

    expect(screen.queryByRole('button', { name: 'No summary' })).toBeNull()
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Show branch summary choices' }),
    )
  })

  // The heading stays in view while the card scrolls in the dock.
  it('open with the heading pinned at the dock top and the question whole', () => {
    renderInShortChat()

    fireEvent.click(screen.getByRole('button', { name: 'Show branch summary choices' }))

    const heading = screen.getByText('Branch summary').closest('[data-docked-header]')
    expect(heading).toHaveClass('sticky', 'top-0')
    expect(screen.getByText('Keep context from the abandoned branch?').className).not.toContain(
      'truncate',
    )
  })

  // The line ended in "Keep context from th…".
  it('start as a line that names the card first, with the question only where 6rem of it fits', () => {
    renderInShortChat()

    const line = screen.getByRole('group', { name: /^Branch summary\./ })
    expect(screen.getByText('Branch summary')).toHaveClass('shrink-0')
    expect(screen.getByText('Keep context from the abandoned branch?')).toHaveClass('min-w-24')
    expect(line).toBeTruthy()
  })

  // The line was 48px, not the 40px of the dock's other lines: its card's py-2 won over its py-0.
  it('start as a line with no padding above or below, and open with it', () => {
    renderInShortChat()
    const line = screen.getByRole('group', { name: /^Branch summary\./ })
    expect(line.className).not.toMatch(/\b(py|pt|pb)-/)

    fireEvent.click(screen.getByRole('button', { name: 'Show branch summary choices' }))

    const card = screen.getByText('Branch summary').closest('[data-docked-header]')?.parentElement
    expect(card?.className.match(/\b(py|pt|pb)-\S+/g)).toEqual(['pt-2'])
  })
})
