import type { SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useComposerStore, useQueuedMessageEditStore } from '@/features/composer/state'
import {
  deliveringResizeObserver,
  forgetResizeObservers,
  resizeObservedTo,
} from '@/test-utils/delivering-resize-observer'
import { layOutDock, place, queued, renderShortDock } from './request-and-queue-dock.test-support'
import { nextFrame } from '@/test-utils/next-frame'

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

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  useQueuedMessageEditStore.setState({ edits: {} })
  queueMock.snapshot = {
    state: 'running',
    revision: 1,
    activeRunId: 'run-1',
    items: [queued('first'), queued('second')],
    waitingOnEdit: false,
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  forgetResizeObservers()
})

// In a short chat opening the queue folds the request above it to its line.
// The folded request is a section around its line, which counted as an opened card beside the queue,
// so the queue stayed at its end.
it('starts an opened queue at its first message where the request above is folded to its line', async () => {
  const scrolled = renderShortDock()

  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  expect(screen.getByRole('region', { name: /^Needs decision\./ })).toBeInTheDocument()
  const [first] = screen.getAllByRole('listitem')
  if (!first) throw new Error('no queued row')
  place(first, -100, 60)
  place(screen.getByRole('region', { name: /^Needs decision\./ }), 60, 60)
  await nextFrame()

  expect(scrolled()).toBe(-100)
})

// Reviewed in a short chat, the request keeps its Hide in a narrow chat that is not short, where the
// queue opens too and the request above shows first. Hide on the request changed no size, so the
// queue's first message stayed under its heading. Where the user had scrolled the dock, they
// scrolled the request, which is gone.
it('starts an opened queue at its first message once the request above it is hidden, scrolled or not', async () => {
  const scrolled = renderShortDock()
  fireEvent.click(screen.getByRole('button', { name: 'Hide request' }))
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  const request = document.querySelector('[data-request-ribbon]')
  if (!request) throw new Error('no opened request')
  place(request, 60, 60)
  scrolled.rerender(false)
  const [first] = screen.getAllByRole('listitem')
  if (!first) throw new Error('no queued row')
  place(first, -100, 60)
  await nextFrame()
  expect(scrolled()).toBe(0)
  fireEvent.wheel(screen.getByTestId('dock'))

  fireEvent.click(screen.getByRole('button', { name: 'Hide request' }))
  await nextFrame()

  expect(scrolled()).toBe(-100)
})

// A first message taller than the dock: `revealInDock` leaves a target that cannot fit, and the
// message stayed where a dock that shrank from its top left it, its top under the room's top.
it('starts an opened queue at the top of a first message taller than the dock', async () => {
  const scrolled = renderShortDock()
  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  const [first] = screen.getAllByRole('listitem')
  if (!first) throw new Error('no queued row')
  place(first, -100, 200)
  await nextFrame()

  expect(scrolled()).toBe(-100)
})

// The queue's line scrolled away under the opened request, and a folded request had to be marked
// for `globals.css` to pin it beside an opened queue.
it('keeps the folded queue at the dock bottom where the dock has room, the folded request marked to pin beside it', () => {
  layOutDock(300, 40)
  renderShortDock()

  const queue = document.querySelector('[data-docked-pinned-bottom]')
  expect(queue).toHaveClass('chat-small:sticky', 'chat-small:bottom-0', 'chat-small:z-20')
  expect(queue).toContainElement(screen.getByRole('button', { name: 'Show queued messages' }))
  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  expect(document.querySelector('[data-docked-pinned-bottom]')).toBeNull()
  expect(screen.getByRole('region', { name: /^Needs decision\./ })).toHaveAttribute(
    'data-request-folded',
  )
})

// In a narrow chat the line scrolled away under a question opened above it, and the question's
// Hide was 167px below where its line's toggle had been in a 420 x 600 pop-out.
it('keeps the queue the user folded at the dock bottom in a chat narrow but not short as well', () => {
  layOutDock(300, 40)
  const dock = renderShortDock()
  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  fireEvent.click(screen.getByRole('button', { name: 'Hide queued messages' }))

  dock.rerender(false)

  expect(document.querySelector('[data-docked-pinned-bottom]')).toContainElement(
    screen.getByRole('button', { name: 'Show queued messages' }),
  )
})

// The queue's line mounts when its first message is queued, in a chat that is already short, and
// the room was measured only while there was no line, so it never pinned.
it('pins the folded queue at the dock bottom where its first message is queued in a chat already short', () => {
  layOutDock(300, 40)
  queueMock.snapshot = { ...queueMock.snapshot, items: [] }
  const dock = renderShortDock()
  expect(screen.queryByRole('button', { name: 'Show queued messages' })).toBeNull()

  queueMock.snapshot = { ...queueMock.snapshot, items: [queued('first')] }
  dock.rerender()

  expect(document.querySelector('[data-docked-pinned-bottom]')).toContainElement(
    screen.getByRole('button', { name: 'Show queued messages' }),
  )
})

// The offset was a constant, 6px too much at 85% with touch, and too little where the queue also
// says it could not be read. Set where the line scrolls instead, it lifted the decisions off it.
it('sets the pinned folded queue measured height on the dock, for the opened card decisions above it', async () => {
  layOutDock(300, 52)
  const dock = renderShortDock()

  expect(document.querySelector('[data-docked-pinned-bottom]')).not.toBeNull()
  expect(screen.getByTestId('dock').style.getPropertyValue('--docked-line-below')).toBe('52px')
  fireEvent.click(screen.getByRole('button', { name: 'Hide request' }))
  layOutDock(150, 52)
  dock.rerender()
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  await act(() => Promise.resolve())
  expect(document.querySelector('[data-docked-pinned-bottom]')).toBeNull()
  expect(screen.getByTestId('dock').style.getPropertyValue('--docked-line-below')).toBe('')
})

// The room was measured with the removed line, 0px high, so a refilled queue pinned in a dock with
// no body row left.
it('measures the room again for the line of a queue that empties and fills again', () => {
  layOutDock(300, 40)
  const dock = renderShortDock()
  expect(document.querySelector('[data-docked-pinned-bottom]')).not.toBeNull()
  const items = queueMock.snapshot.items
  queueMock.snapshot = { ...queueMock.snapshot, items: [] }
  dock.rerender()

  layOutDock(150, 40)
  queueMock.snapshot = { ...queueMock.snapshot, items }
  dock.rerender()

  // 150px less the queue, the heading and the decisions, 40px each, leaves 30px: under 2.5rem.
  expect(screen.getByRole('button', { name: 'Show queued messages' })).toBeInTheDocument()
  expect(document.querySelector('[data-docked-pinned-bottom]')).toBeNull()
})

// A notice gives way to the folded queue's line before the line stops pinning, and to one whole
// queued message of an opened queue (`noticeRoom`), which find them by these marks.
it('marks the folded queue as the line at the dock bottom, pinned or not, and an opened queue rows as its body', () => {
  layOutDock(150, 40)
  renderShortDock()

  expect(document.querySelector('[data-docked-bottom-line]')).toContainElement(
    screen.getByRole('button', { name: 'Show queued messages' }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))

  expect(document.querySelector('[data-docked-bottom-line]')).toBeNull()
  expect(document.querySelectorAll('[data-docked-row]')).toHaveLength(2)
})

// Pinned in a dock too short for it, a line lay under the opened request's decisions at 110% in the
// smallest pop-out with touch, and a tap meant for its toggle reached Allow once.
// Left at the dock's end, where the dock starts, the opened request's decisions sat on the line,
// over the request's pinned heading.
it('lets the folded queue scroll with the dock, out of view below the opened request, where pinning it leaves the request no body row', async () => {
  vi.stubGlobal('ResizeObserver', deliveringResizeObserver(150))
  layOutDock(150, 40)
  const scrolled = renderShortDock()
  fireEvent.click(screen.getByRole('button', { name: 'Hide request' }))
  await nextFrame()
  expect(document.querySelector('[data-docked-pinned-bottom]')).not.toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  act(() => resizeObservedTo(150))

  // 150px less the queue, the heading and the decisions, 40px each, leaves 30px: under 2.5rem.
  expect(screen.getByRole('button', { name: 'Show queued messages' })).toBeInTheDocument()
  expect(document.querySelector('[data-docked-pinned-bottom]')).toBeNull()
  expect(scrolled()).toBe(-40)
})

/** The opened request 200px above the dock's top, its title in it, and the opened queue below it. */
function placeOpenedCards() {
  const request = document.querySelector('[data-request-ribbon]')
  const title = document.querySelector('[data-docked-card-title]')
  const queue = screen.getByTestId('dock').firstElementChild?.lastElementChild
  const [first] = screen.getAllByRole('listitem')
  if (!request || !title || !queue || !first) throw new Error('no opened request or queue')
  place(request, -200, 100)
  place(title, -190, 20)
  place(queue, -100, 300)
  place(first, 300, 60)
}

// The dock starts at its end, the queue's: a request opened above a long opened queue in a narrow
// chat that is not short was out of view, and the queue started at its first message under it.
it('starts a request opened above an opened queue at its top in a narrow chat, the queue giving way', async () => {
  const scrolled = renderShortDock()
  scrolled.rerender(false)
  placeOpenedCards()
  await nextFrame()

  expect(scrolled()).toBe(-200)
})

// Opening the queue changes no size the dock sees where it is at its greatest height already, and
// the dock, kept at its end, took the request out of view.
it('starts the request at its top again once the queue below it opens, scrolled or not', async () => {
  const scrolled = renderShortDock()
  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  scrolled.rerender(false)
  fireEvent.click(screen.getByRole('button', { name: 'Hide queued messages' }))
  await nextFrame()
  expect(scrolled()).toBe(0)
  fireEvent.wheel(screen.getByTestId('dock'))

  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  placeOpenedCards()
  await act(() => Promise.resolve())
  await nextFrame()

  expect(scrolled()).toBe(-200)
})

// It arrived as its line, and opened with Review; arriving opened, it is taller than the dock at
// 125%, and the dock, which starts at its end, showed its decisions under its heading, not its top.
it('starts a request arriving opened in a short chat at its top', async () => {
  const scrolled = renderShortDock()
  const request = document.querySelector('[data-request-ribbon]')
  const title = document.querySelector('[data-docked-card-title]')
  if (!request || !title) throw new Error('no opened request')
  place(request, -80, 200)
  place(title, -70, 20)
  await nextFrame()

  expect(scrolled()).toBe(-80)
})

// The dock starts at its end, the queue's line: with a notice, the request's line showed 15px of
// its 50px at 125% in the smallest pop-out with touch.
it('starts the dock at the folded request line where it and the folded queue overflow the dock', async () => {
  const scrolled = renderShortDock()
  fireEvent.click(screen.getByRole('button', { name: 'Hide request' }))
  const line = document.querySelector('[data-request-folded] [data-docked-card="collapsed"]')
  if (!line) throw new Error('no folded request')
  place(line, -35, 50)
  await nextFrame()

  expect(scrolled()).toBe(-35)
})
