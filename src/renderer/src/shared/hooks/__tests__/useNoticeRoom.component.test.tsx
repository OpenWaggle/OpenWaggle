import { act, render, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import { useNoticeRoom } from '@/shared/hooks/useNoticeRoom'
import { bodyRowHeight, pinnedRowsHeight } from '@/shared/lib/dock-room'
import {
  deliveringResizeObserver,
  forgetResizeObservers,
} from '@/test-utils/delivering-resize-observer'

/** The pinned rows of an opened request, each this many pixels high in the dock below. */
const ROW_HEIGHT = 60

/** A short chat's transcript and dock, as `ChatPanel` and `ChatComposerDock` hold them. */
function Chat({ notice }: { readonly notice: boolean }) {
  const dock = useRef<HTMLDivElement>(null)
  const room = useNoticeRoom(dock)
  return (
    <div data-chat-panel-main="">
      <div data-chat-transcript-area="" data-testid="transcript">
        {notice ? (
          <output data-notification-stack="">
            <div data-notification-level="error" />
          </output>
        ) : null}
      </div>
      <div data-chat-dock="" data-dock-notice={room} data-testid="dock" ref={dock}>
        <div>
          <div data-docked-header="" />
          <div data-docked-actions="pinned" />
        </div>
      </div>
    </div>
  )
}

function chatIn(notice: boolean, short: boolean) {
  return (
    <ChatSurfaceSizeContext value={{ narrow: true, short }}>
      <Chat notice={notice} />
    </ChatSurfaceSizeContext>
  )
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/**
 * Lays the chat out as the smallest pop-out at 100% with touch: 222px for the transcript and the
 * dock, the notice's heights as `globals.css` computes them, a 40px body row at 16px a rem.
 */
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', deliveringResizeObserver(222))
  document.documentElement.style.fontSize = '16px'
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function height(
    this: HTMLElement,
  ) {
    return this.matches('[data-docked-header], [data-docked-actions]') ? ROW_HEIGHT : 0
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function box(
    this: HTMLElement,
  ) {
    const height = { transcript: 72, dock: 150 }[this.getAttribute('data-testid') ?? ''] ?? 0
    return new DOMRect(0, 0, 300, height)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  forgetResizeObservers()
})

function setRooms(rooms: { readonly full: string; readonly line: string; readonly title: string }) {
  const transcript = screen.getByTestId('transcript')
  transcript.style.setProperty('--notice-room-full', rooms.full)
  transcript.style.setProperty('--notice-room-line', rooms.line)
  transcript.style.setProperty('--notice-room-title', rooms.title)
}

// The opened request's two rows and a body row need 160px of 222px. A notice at its 4.5rem leaves
// 150px and at its title and one line 159px, so it keeps its title.
it('marks the dock for the notice to keep its title once it shows beside an opened card', async () => {
  const view = render(chatIn(false, true))
  setRooms({ full: '72px', line: '63px', title: '41px' })
  // The observers' first report measures the chat with no notice.
  await act(nextFrame)
  expect(screen.getByTestId('dock')).toHaveAttribute('data-dock-notice', 'full')

  view.rerender(chatIn(true, true))

  // The notice stack mounting in the transcript, which a mutation observer reports.
  await waitFor(() =>
    expect(screen.getByTestId('dock')).toHaveAttribute('data-dock-notice', 'title'),
  )
})

it('gives the notice its whole room back once the chat is no longer short', async () => {
  const view = render(chatIn(true, true))
  setRooms({ full: '72px', line: '63px', title: '41px' })
  await waitFor(() =>
    expect(screen.getByTestId('dock')).toHaveAttribute('data-dock-notice', 'title'),
  )

  view.rerender(chatIn(true, false))

  expect(screen.getByTestId('dock')).toHaveAttribute('data-dock-notice', 'full')
})

// An opened queue keeps one whole message beside the notice, 44px at 100% with touch.
it('counts the opened queue first message as the body row where it is taller than a touch row', () => {
  const dock = document.createElement('div')
  dock.innerHTML = '<ol><li data-docked-row=""></li></ol><div data-docked-card="line"></div>'
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(44)

  expect(bodyRowHeight(dock)).toBe(44)
  dock.querySelector('[data-docked-card="line"]')?.remove()
  expect(bodyRowHeight(dock)).toBe(40)
})

// The rows the dock pins beside an opened card: its heading and decisions, and the folded request's
// line under it, but not the folded queue's shell, which the pin may let scroll.
it('sums the opened card pinned rows and the folded request line, less the shell it asks about', () => {
  const dock = document.createElement('div')
  dock.innerHTML =
    '<section><div data-docked-header=""></div><div data-docked-actions="pinned"></div></section><section data-request-folded=""></section><div data-docked-bottom-line=""><div data-docked-card="line"></div></div>'
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(30)

  expect(pinnedRowsHeight(dock, dock.querySelector('[data-docked-bottom-line]'))).toBe(90)
})
