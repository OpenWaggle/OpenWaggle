import { SessionId } from '@shared/types/brand'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import { focusVisibleOnlyFromTheKeyboard } from '@/test-utils/mouse-focus'
import {
  openedEdit,
  queueItem,
  snapshotOf,
} from '../../hooks/__tests__/queued-message-edit.test-support'
import { useComposerActivityStore } from '../../state/composer-activity-store'
import { useComposerStore } from '../../state/composer-store'
import { useQueuedMessageEditStore } from '../../state/queued-message-edit-store'
import { QueuedMessages } from '../QueuedMessages'

/*
 * `docs/specs/session-pop-out.md`, "The chat surface at small sizes": in a short chat the queue
 * starts as one line, and the user folds and opens it.
 */
const queueMock = vi.hoisted(() => {
  const mock: { snapshot: SessionFollowUpQueueSnapshot } & Record<
    'beginEdit' | 'withdraw',
    ReturnType<typeof vi.fn>
  > = {
    snapshot: { state: 'running', revision: 1, activeRunId: null, items: [], waitingOnEdit: false },
    beginEdit: vi.fn(),
    withdraw: vi.fn(),
  }
  return mock
})

vi.mock('@/features/chat/hooks/useSessionFollowUpQueue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSessionFollowUpQueue: () => ({
    snapshot: queueMock.snapshot,
    error: null,
    refresh: vi.fn(),
    beginEdit: queueMock.beginEdit,
    withdraw: queueMock.withdraw,
  }),
}))

const SESSION_A = SessionId('session-a')
const SESSION_B = SessionId('session-b')
const FIRST = queueItem({ id: 'first', text: 'first message' })
const SECOND = queueItem({ id: 'second', text: 'second message' })

function dockFor(sessionId: SessionId, short = true) {
  return (
    <ChatSurfaceSizeContext value={{ narrow: true, short }}>
      <QueuedMessages sessionId={sessionId} onSteer={vi.fn()} isStreaming onToast={vi.fn()} />
    </ChatSurfaceSizeContext>
  )
}

/** Gives an element the box the app measured: jsdom lays nothing out. */
function place(element: Element, top: number, height: number) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 300, height))
}

afterEach(() => {
  vi.restoreAllMocks()
})

function lastButtonOfQueue() {
  const buttons = within(screen.getByRole('group', { name: /^Queued: 2\./ })).getAllByRole('button')
  return buttons.at(-1)
}

describe('the queue in a short chat', () => {
  beforeEach(() => {
    useComposerStore.setState(useComposerStore.getInitialState())
    useComposerStore.getState().switchScopedDraftContext('project:/repo:session:session-a:main')
    useQueuedMessageEditStore.setState({ edits: {} })
    useComposerActivityStore.setState({ drafts: {} })
    queueMock.snapshot = snapshotOf([FIRST, SECOND])
    queueMock.beginEdit.mockReset().mockResolvedValue(openedEdit(FIRST))
    queueMock.withdraw.mockReset().mockResolvedValue(undefined)
  })

  it('starts as one line, its rows hidden', () => {
    render(dockFor(SESSION_A))

    expect(screen.queryByRole('list', { name: 'Queued messages' })).toBeNull()
    expect(lastButtonOfQueue()).toBe(screen.getByRole('button', { name: 'Show queued messages' }))
  })

  // The last row's Dismiss took the place of the button just clicked.
  it('opens with the rows above the line and the fold toggle where it was', () => {
    render(dockFor(SESSION_A))

    fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))

    expect(screen.getByRole('list', { name: 'Queued messages' })).toBeTruthy()
    const hide = screen.getByRole('button', { name: 'Hide queued messages' })
    expect(lastButtonOfQueue()).toBe(hide)
    expect(hide).toHaveAttribute('aria-expanded', 'true')
    expect(document.activeElement).toBe(hide)
  })

  // The queue could not be folded again.
  it('folds again on Hide', () => {
    render(dockFor(SESSION_A))
    fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))

    fireEvent.click(screen.getByRole('button', { name: 'Hide queued messages' }))

    expect(screen.queryByRole('list', { name: 'Queued messages' })).toBeNull()
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Show queued messages' }),
    )
  })

  // One Session's opened queue opened every later queue in the window.
  it('starts over as a line in another Session', () => {
    const { rerender } = render(dockFor(SESSION_A))
    fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))

    rerender(dockFor(SESSION_B))

    expect(screen.queryByRole('list', { name: 'Queued messages' })).toBeNull()
  })

  // The edit gets the room of a short chat. The user did not hide the queue, so a taller chat
  // shows it whole again, as after another card opened.
  it('folds to its line when a message is opened for editing, and follows the chat size', () => {
    const { rerender } = render(dockFor(SESSION_A))
    fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))

    fireEvent.click(screen.getByRole('button', { name: 'Edit queued message: first message' }))

    expect(screen.queryByRole('list', { name: 'Queued messages' })).toBeNull()
    expect(queueMock.beginEdit).toHaveBeenCalled()
    rerender(dockFor(SESSION_A, false))
    expect(screen.getByRole('list', { name: 'Queued messages' })).toBeTruthy()
  })

  // Edit folded the queue in a taller chat too, once the toggle had been used.
  it('stays open for an edit once the chat is no longer short', () => {
    const { rerender } = render(dockFor(SESSION_A))
    fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
    rerender(dockFor(SESSION_A, false))

    fireEvent.click(screen.getByRole('button', { name: 'Edit queued message: first message' }))

    expect(screen.getByRole('list', { name: 'Queued messages' })).toBeTruthy()
  })

  /** The opened queue, its second row's Edit under its pinned line: returns Edit and the scroll. */
  function openWithEditUnderTheLine() {
    let scrollTop = 0
    render(<div style={{ overflowY: 'auto' }}>{dockFor(SESSION_A)}</div>)
    fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
    const line = screen.getByRole('group', { name: /^Queued: 2\./ })
    const scroller = line.closest<HTMLElement>('[style]')
    if (!scroller) throw new Error('no scroller')
    Object.defineProperty(scroller, 'scrollTop', {
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value
      },
    })
    line.style.position = 'sticky'
    const edit = screen.getByRole('button', { name: 'Edit queued message: second message' })
    place(scroller, 0, 120)
    place(line, 80, 40)
    place(edit, 90, 24)
    return { edit, scrolled: () => scrollTop }
  }

  // Tab put a row's controls under the opened queue's pinned line.
  it('shows a row that takes focus from the keyboard above its pinned line, not under it', () => {
    const { edit, scrolled } = openWithEditUnderTheLine()

    edit.focus()

    // The control ends 114px down, under the line from 80px: the dock scrolls it 34px up.
    expect(scrolled()).toBe(34)
  })

  // A press on the visible part of that Edit focused it, the dock moved it, and the release landed
  // elsewhere: the click was lost.
  it('leaves the dock still for the focus a mouse press gives', () => {
    const { edit, scrolled } = openWithEditUnderTheLine()
    focusVisibleOnlyFromTheKeyboard()

    edit.focus()

    expect(scrolled()).toBe(0)
  })

  /** The queue paused on a first message that needs the user, folded to its line. */
  it('shows whole, with no fold toggle, in a chat that is not short', () => {
    render(dockFor(SESSION_A, false))

    expect(screen.getByRole('list', { name: 'Queued messages' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /queued messages$/ })).toBeNull()
  })

  // The layout check: a main window whose docked Summary leaves the composer about 22rem wide is
  // not a narrow chat, and a message that needed the user showed its warning a word to a line.
  it('lets a row wrap at any chat width, its message min-w-30 and its controls ml-auto, for a line of their own (the layout check measures it)', () => {
    render(
      <ChatSurfaceSizeContext value={{ narrow: false, short: false }}>
        <QueuedMessages sessionId={SESSION_A} onSteer={vi.fn()} isStreaming onToast={vi.fn()} />
      </ChatSurfaceSizeContext>,
    )

    const [row] = screen.getAllByRole('listitem')
    if (!row) throw new Error('no queued row')
    expect(row).toHaveClass('flex-wrap')
    expect(within(row).getByText('first message').closest('div.flex-col')).toHaveClass('min-w-30')
    expect(
      within(row).getByRole('button', { name: 'Dismiss queued message: first message' })
        .parentElement,
    ).toHaveClass('ml-auto')
  })

  // The opened queue's heading scrolled out under the pop-out's header.
  it('pins its heading at the dock top in a small chat, rounded at the top (chat-small:sticky, top-0, rounded-t-xl; the layout check measures it)', () => {
    render(dockFor(SESSION_A, false))

    const heading = screen.getByText('Queued').closest('div.flex-col')
    expect(heading?.className).toContain('chat-small:sticky')
    expect(heading?.className).toContain('chat-small:top-0')
    // Square, it covered the dock's rounded top corners.
    expect(heading?.className).toContain('chat-small:rounded-t-xl')
  })

  // At 320 x 568 and 125% with touch the opened heading read "Quet".
  it('lets the heading word shorten first, its count shrink-0 (the layout check measures it)', () => {
    render(dockFor(SESSION_A, false))

    const word = screen.getByText('Queued')
    expect(word).toHaveClass('min-w-0', 'truncate')
    expect(word.nextElementSibling).toHaveTextContent('2')
    expect(word.nextElementSibling).toHaveClass('shrink-0')
    expect(word.parentElement).toHaveClass('min-w-0')
  })

  // The layout check: on a 360 x 640 phone page Pause's hit area overlapped the first row's.
  it('keeps room under its heading for touch, so Pause and the first row do not overlap', () => {
    render(dockFor(SESSION_A, false))

    expect(screen.getByText('Queued').closest('div.flex-col')).toHaveClass(
      'chat-small:pointer-coarse:pb-2',
    )
  })

  it('keeps the line of an opened queue at the dock bottom, over the rows that scroll', () => {
    render(dockFor(SESSION_A))
    fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))

    expect(screen.getByRole('group', { name: /^Queued: 2\./ })).toHaveClass('sticky', 'bottom-0')
  })

  // On a 320 x 568 phone page at 125% with touch the opened queue's line read "Queu", the word and
  // count cut as one by the line, with no ellipsis. Then it read "Q.." beside the whole count.
  it('lets its line shorten the word with an ellipsis to 2.25rem, then wrap it away, the count whole (the layout check measures it)', () => {
    render(dockFor(SESSION_A))
    fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
    const line = screen.getByRole('group', { name: /^Queued: 2\./ })

    const word = within(line).getByText('Queued')
    expect(word).toHaveClass('min-w-9', 'max-w-fit', 'grow', 'basis-0', 'truncate')
    // The count first, the row right to left: what wraps to the clipped row is the word.
    expect(word.previousElementSibling).toHaveTextContent('2')
    expect(word.previousElementSibling).toHaveClass('shrink-0')
    expect(word.parentElement).toHaveClass(
      'flex',
      'min-w-0',
      'flex-row-reverse',
      'flex-wrap',
      'justify-end',
      'h-4',
      'overflow-hidden',
    )
  })

  // The line ended in one cut word of the first message.
  it('says how many wait whole, and shows the first message only where 6rem of it fits', () => {
    render(dockFor(SESSION_A))

    const line = screen.getByRole('group', { name: /^Queued: 2\./ })
    // The name is wider than its line only alone on it, the message wrapped away.
    expect(within(line).getByText('Queued').parentElement).toHaveClass('min-w-0')
    expect(within(line).getByText('first message')).toHaveClass('min-w-24', 'truncate')
    expect(within(line).getByText('first message').parentElement).toHaveClass(
      'flex-wrap',
      'h-4',
      'overflow-hidden',
    )
  })
})
