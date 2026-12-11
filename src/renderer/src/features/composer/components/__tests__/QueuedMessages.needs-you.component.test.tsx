import { SessionId } from '@shared/types/brand'
import { act, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import { queueItem, snapshotOf } from '../../hooks/__tests__/queued-message-edit.test-support'
import { useComposerStore } from '../../state/composer-store'
import { useQueuedMessageEditStore } from '../../state/queued-message-edit-store'
import { QueuedMessages } from '../QueuedMessages'

/*
 * A short chat's queue line when its first message needs the user (`docs/specs/session-pop-out.md`,
 * "The chat surface at small sizes"): the sentence, "Needs you", or Resume as its icon.
 */
const queueMock = vi.hoisted(() => {
  const mock: { snapshot: SessionFollowUpQueueSnapshot } = {
    snapshot: { state: 'running', revision: 1, activeRunId: null, items: [], waitingOnEdit: false },
  }
  return mock
})

vi.mock('@/features/chat/hooks/useSessionFollowUpQueue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSessionFollowUpQueue: () => ({
    snapshot: queueMock.snapshot,
    error: null,
    refresh: vi.fn(),
    beginEdit: vi.fn(),
    withdraw: vi.fn(),
  }),
}))

const SESSION_A = SessionId('session-a')
const FIRST = queueItem({ id: 'first', text: 'first message' })
const SECOND = queueItem({ id: 'second', text: 'second message' })

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  useQueuedMessageEditStore.setState({ edits: {} })
})

afterEach(() => {
  vi.restoreAllMocks()
})

function renderNeedsYou() {
  queueMock.snapshot = {
    ...snapshotOf([queueItem({ ...FIRST, deliveryState: 'needs_attention' }), SECOND]),
    state: 'paused',
    pauseReason: 'requested',
  }
  render(
    <ChatSurfaceSizeContext value={{ narrow: true, short: true }}>
      <QueuedMessages sessionId={SESSION_A} onSteer={vi.fn()} isStreaming onToast={vi.fn()} />
    </ChatSurfaceSizeContext>,
  )
  return screen.getByRole('group', { name: /^Queue paused: 2\./ })
}

/** The line's label `width` px wide, with text 7px a character: jsdom lays nothing out. */
function layOutLabelAt(width: number) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function measure(
    this: HTMLElement,
  ) {
    return new DOMRect(0, 0, (this.textContent ?? '').length * 7, 16)
  })
}

// Cut, the sentence read "The first messa…", and "T…" on a phone page.
it('says "Needs you" on the line where the whole sentence does not fit, the name keeping it', () => {
  // The sentence is 27 characters, 189px.
  layOutLabelAt(150)
  const line = renderNeedsYou()

  expect(within(line).getByText('Needs you')).toBeInTheDocument()
  expect(line).toHaveAccessibleName(/The first message needs you/)
  expect(within(line).getByRole('button', { name: 'Resume' })).toHaveTextContent('Resume')
})

// In the main window at 800 x 600 at 125% the label had 55px, "Needs you" 74px.
it('shows Resume as its icon, named and titled Resume, where even "Needs you" does not fit', () => {
  // "Needs you" is 9 characters, 63px.
  layOutLabelAt(60)
  const line = renderNeedsYou()

  expect(within(line).getByText('Needs you')).toBeInTheDocument()
  const resume = within(line).getByRole('button', { name: 'Resume' })
  expect(resume).toHaveAttribute('title', 'Resume')
  expect(resume).not.toHaveTextContent('Resume')
})

it('keeps Resume as its icon once the label has its word, so the line does not flip back', async () => {
  layOutLabelAt(60)
  const line = renderNeedsYou()
  // Laid out again with Resume's word, 42px, given to the label, then measured again.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(102)
  await act(async () => {
    document.documentElement.style.setProperty('--qa-restyle', '1')
    await Promise.resolve()
  })
  document.documentElement.style.removeProperty('--qa-restyle')

  expect(within(line).getByRole('button', { name: 'Resume' })).not.toHaveTextContent('Resume')
})

it('says the whole sentence on the line where it fits', () => {
  layOutLabelAt(200)
  const line = renderNeedsYou()

  expect(within(line).getByText('The first message needs you')).toBeInTheDocument()
})

// Resume did nothing, and said why only in its tooltip.
it('says on the line that the first message needs the user, the warning first with truncate and flex-wrap h-4 (the layout check measures it)', () => {
  const line = renderNeedsYou()
  expect(line).toHaveAccessibleName(/The first message needs you/)
  // After the status the warning wrapped whole to the clipped second row, and at 125% in a 420px
  // pop-out only its icon showed. It now leads its row and shortens last; the status follows, and
  // is what goes to the clipped row where both do not fit.
  const warning = within(line).getByText('The first message needs you')
  expect(warning).toHaveClass('min-w-0', 'truncate')
  expect(warning.parentElement?.firstElementChild).toBe(warning)
  expect(warning.nextElementSibling).toHaveTextContent('Queue paused 2')
  expect(warning.parentElement).toHaveClass('flex-wrap', 'h-4', 'overflow-hidden')
})
