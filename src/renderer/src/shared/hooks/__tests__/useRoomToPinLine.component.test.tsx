import { act, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { DOCKED_ACTIONS_ATTRIBUTE, DOCKED_HEADER_ATTRIBUTE } from '../../lib/docked-card-reveal'
import { useRoomToPinLine } from '../useRoomToPinLine'

const DOCK_PX = 200
const ROW_PX = 40
const DECISIONS_PX = 60

/** The notice's heights at 100% with touch in the smallest pop-out, as `globals.css` sets them. */
function setNoticeRooms(transcript: HTMLElement | null) {
  transcript?.style.setProperty('--notice-room-full', '72px')
  transcript?.style.setProperty('--notice-room-line', '63px')
  transcript?.style.setProperty('--notice-room-title', '41px')
}

/**
 * A dock with an opened card's pinned heading and decisions above the folded queue's line, and the
 * transcript beside it where `transcript` holds, in a short chat unless `short` is false.
 */
function Dock({
  transcript = false,
  short = true,
}: {
  readonly transcript?: boolean
  readonly short?: boolean
}) {
  const line = useRef<HTMLDivElement>(null)
  const pinned = useRoomToPinLine(line, true)
  return (
    <div data-chat-panel-main="" {...(short ? { 'data-chat-short': '' } : {})}>
      {transcript ? <div data-chat-transcript-area="" ref={setNoticeRooms} /> : null}
      <div data-testid="dock" style={{ overflowY: 'auto' }}>
        <section>
          <div data-testid="heading" {...{ [DOCKED_HEADER_ATTRIBUTE]: '' }} />
          <div {...{ [DOCKED_ACTIONS_ATTRIBUTE]: 'pinned' }} />
        </section>
        <div ref={line}>{pinned ? 'line pinned' : 'line scrolls'}</div>
      </div>
    </div>
  )
}

/** jsdom lays nothing out: each row a touch row, the heading two once it holds the question. */
function layOut(dockHeight = DOCK_PX) {
  document.documentElement.style.fontSize = '16px'
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function height(
    this: HTMLElement,
  ) {
    return this.getAttribute('data-testid') === 'dock' ? dockHeight : 0
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function box(
    this: HTMLElement,
  ) {
    return new DOMRect(0, 0, 300, this.getAttribute('data-testid') === 'dock' ? dockHeight : 0)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function height(
    this: HTMLElement,
  ) {
    if (this.hasAttribute(DOCKED_ACTIONS_ATTRIBUTE)) return DECISIONS_PX
    if (this.hasAttribute(DOCKED_HEADER_ATTRIBUTE)) return ROW_PX * (1 + this.childElementCount)
    return ROW_PX
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

// The question moved into the heading after the line pinned, which changed no size the observer
// saw, so the line stayed pinned and the request had no row of its body on a 320px phone page.
it('lets the line scroll once a question moving into the pinned heading leaves the opened card no body row', async () => {
  layOut()
  render(<Dock />)
  expect(screen.getByText('line pinned')).toBeInTheDocument()

  await act(async () => {
    screen.getByTestId('heading').append(document.createElement('p'))
  })

  expect(screen.getByText('line scrolls')).toBeInTheDocument()
})

// The opened card's decisions pin above the line, and moved 48px at 110% in the smallest pop-out as
// a notice left a dock that then had room for it. With no notice showing, a notice at its title and
// one line would leave 159px of these 222px, under the 180px the card and the line need.
it('decides the line pin by the room a notice would leave, so a notice coming or going never moves it', () => {
  layOut(222)
  render(<Dock transcript />)

  expect(screen.getByText('line scrolls')).toBeInTheDocument()
})

// A chat that is narrow but not short keeps the transcript's 4.5rem, 72px here, with or without a
// notice. These 250px leave the card and the line the 180px they need only where a notice may come
// down to its title and one line.
it.each([
  ['a short chat', true, 'line pinned'],
  ['a chat narrow but not short', false, 'line scrolls'],
])(
  'decides the line pin in %s by the transcript room a notice keeps there',
  (_chat, short, shows) => {
    layOut(250)
    render(<Dock transcript short={short} />)

    expect(screen.getByText(shows)).toBeInTheDocument()
  },
)

// Grown as a notice left, the dock brought the line into view at its end, and the opened request's
// decisions rose 48px at 110% in the smallest pop-out. The dock's content is 300px here.
it('lets the dock grow no taller than its content less the line while the line gives way', async () => {
  layOut()
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(300)
  render(<Dock />)
  const dock = screen.getByTestId('dock')
  expect(dock.style.getPropertyValue('max-height')).toBe('')

  await act(async () => {
    screen.getByTestId('heading').append(document.createElement('p'))
  })

  expect(screen.getByText('line scrolls')).toBeInTheDocument()
  expect(dock.style.getPropertyValue('max-height')).toBe('260px')
})
