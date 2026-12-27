import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOOLTIP_NEXT_WITHIN_MS, TOOLTIP_OPEN_DELAY_MS } from '@/shared/lib/tooltip-controller'
import {
  deliveringResizeObserver,
  forgetResizeObservers,
  resizeObservedTo,
} from '@/test-utils/delivering-resize-observer'
import { Button } from '../Button'
import { TooltipHost } from '../TooltipHost'

const FRAME_MS = 20

function renderWithTooltip(children: ReactNode) {
  const ui = (content: ReactNode) => (
    <div>
      {content}
      <p>Elsewhere</p>
      <TooltipHost />
    </div>
  )
  const view = render(ui(children))
  return { ...view, change: (content: ReactNode) => view.rerender(ui(content)) }
}

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

function moveTo(element: Element, pointerType = 'mouse') {
  fireEvent.pointerOver(element, { pointerType })
}

function hover(element: Element) {
  moveTo(element)
  wait(TOOLTIP_OPEN_DELAY_MS)
}

const tooltip = () => screen.queryByRole('tooltip')
const button = (name: string) => screen.getByRole('button', { name })

const DETACH = (
  <Button aria-label="Detach" title="Detach as standalone session" aria-description="Keeps it.">
    <svg />
  </Button>
)
const COPY = (
  <Button aria-label="Copy" title="Copy">
    <svg />
  </Button>
)

describe('TooltipHost', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    forgetResizeObservers()
  })

  it('shows a title almost at once, with the line that explains it', () => {
    renderWithTooltip(DETACH)
    moveTo(button('Detach'))
    wait(TOOLTIP_OPEN_DELAY_MS - 1)
    expect(tooltip()).toBeNull()
    wait(1)
    expect(tooltip()).toHaveTextContent('Detach as standalone sessionKeeps it.')
    expect(TOOLTIP_OPEN_DELAY_MS).toBeLessThanOrEqual(100)
  })

  it('takes the title off while the pointer is on it, so the browser shows none', () => {
    renderWithTooltip(DETACH)
    hover(button('Detach'))
    expect(button('Detach')).toHaveAttribute('title', '')
    moveTo(screen.getByText('Elsewhere'))
    expect(tooltip()).toBeNull()
    expect(button('Detach')).toHaveAttribute('title', 'Detach as standalone session')
  })

  it('opens the next tooltip with no delay, until the pointer has been away', () => {
    renderWithTooltip([<div key="a">{DETACH}</div>, <div key="b">{COPY}</div>])
    hover(button('Detach'))
    moveTo(button('Copy'))
    expect(tooltip()).toHaveTextContent('Copy')
    moveTo(screen.getByText('Elsewhere'))
    wait(TOOLTIP_NEXT_WITHIN_MS)
    moveTo(button('Copy'))
    expect(tooltip()).toBeNull()
  })

  it('says why a disabled button is off', () => {
    renderWithTooltip(
      <Button disabled title="Ask other models" aria-description="Wait for the run.">
        <svg data-testid="glyph" />
      </Button>,
    )
    hover(screen.getByTestId('glyph'))
    expect(tooltip()).toHaveTextContent('Wait for the run.')
  })

  it('draws a shortcut as keys', () => {
    renderWithTooltip(
      <Button aria-label="Terminal" title="Open session terminal (⌘J)">
        <svg />
      </Button>,
    )
    hover(button('Terminal'))
    expect([...(tooltip()?.querySelectorAll('kbd') ?? [])].map((key) => key.textContent)).toEqual([
      '⌘',
      'J',
    ])
    expect(tooltip()).not.toHaveTextContent('(')
  })

  it('does not repeat text that shows in full, and shows it once it is cut off', () => {
    renderWithTooltip(
      <span title="feat/tooltips" style={{ overflow: 'hidden' }}>
        feat/tooltips
      </span>,
    )
    const branch = screen.getByText('feat/tooltips')
    hover(branch)
    expect(tooltip()).toBeNull()
    moveTo(screen.getByText('Elsewhere'))
    vi.spyOn(branch, 'scrollWidth', 'get').mockReturnValue(200)
    hover(branch)
    expect(tooltip()).toHaveTextContent('feat/tooltips')
  })

  it('shows only the explanation on a button that already shows its name', () => {
    renderWithTooltip(<Button aria-description="Archives the others.">Keep</Button>)
    hover(button('Keep'))
    expect(tooltip()?.textContent).toBe('Archives the others.')
  })

  it('shows none inside an empty title, where a hover card opens', () => {
    renderWithTooltip(
      <div title="The row">
        <span title="">
          <Button aria-description="Shows the pull requests">PR</Button>
        </span>
      </div>,
    )
    hover(button('PR'))
    expect(tooltip()).toBeNull()
  })

  it('leaves the title of a frame, which is its accessible name', () => {
    renderWithTooltip(<iframe title="Extension module" />)
    hover(screen.getByTitle('Extension module'))
    expect(tooltip()).toBeNull()
    expect(screen.getByTitle('Extension module')).toBeInTheDocument()
  })

  it('follows a title that changes under the pointer, and gives the new one back', async () => {
    const view = renderWithTooltip(COPY)
    const copy = button('Copy')
    hover(copy)
    view.change(
      <Button aria-label="Copy" title="Copied">
        <svg />
      </Button>,
    )
    await act(async () => Promise.resolve())
    expect(tooltip()).toHaveTextContent('Copied')
    moveTo(screen.getByText('Elsewhere'))
    expect(copy).toHaveAttribute('title', 'Copied')
  })

  it('closes on a press and on a key, and stays closed while the pointer rests', () => {
    renderWithTooltip(COPY)
    hover(button('Copy'))
    fireEvent.pointerDown(button('Copy'))
    expect(tooltip()).toBeNull()
    moveTo(button('Copy'))
    wait(TOOLTIP_OPEN_DELAY_MS)
    expect(tooltip()).toBeNull()
    moveTo(screen.getByText('Elsewhere'))
    hover(button('Copy'))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(tooltip()).toBeNull()
  })

  it('closes when its element goes away with no pointer event, and when the window resizes', () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(0))
    const rects = vi.spyOn(Element.prototype, 'getClientRects')
    rects.mockReturnValue(Object.assign([new DOMRect(0, 0, 20, 20)], { item: () => null }))
    const view = renderWithTooltip(COPY)
    hover(button('Copy'))
    wait(FRAME_MS)
    expect(tooltip()).toHaveTextContent('Copy')
    fireEvent(window, new Event('resize'))
    expect(tooltip()).toBeNull()
    moveTo(screen.getByText('Elsewhere'))
    hover(button('Copy'))
    expect(tooltip()).toHaveTextContent('Copy')
    rects.mockRestore()
    view.change(null)
    act(() => resizeObservedTo(0))
    expect(tooltip()).toBeNull()
  })

  it('closes when the pointer or the window goes, and when its element scrolls away', () => {
    renderWithTooltip(<div data-testid="list">{COPY}</div>)
    const closes = [
      () => fireEvent.pointerLeave(document.documentElement),
      () => fireEvent.blur(window),
      () => fireEvent.scroll(screen.getByTestId('list')),
    ]
    for (const close of closes) {
      moveTo(screen.getByText('Elsewhere'))
      hover(button('Copy'))
      expect(tooltip()).toHaveTextContent('Copy')
      close()
      expect(tooltip()).toBeNull()
    }
  })

  it('stays open when something else scrolls, and follows an element Tab scrolls into view', () => {
    renderWithTooltip([
      <div key="scroller" data-testid="scroller">
        {COPY}
      </div>,
      <ul key="other" />,
    ])
    hover(button('Copy'))
    fireEvent.scroll(screen.getByRole('list'))
    expect(tooltip()).toHaveTextContent('Copy')
    moveTo(screen.getByText('Elsewhere'))
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => button('Copy').focus())
    const place = vi.spyOn(button('Copy'), 'getBoundingClientRect')
    place.mockReturnValue(new DOMRect(0, 100, 20, 20))
    fireEvent.scroll(screen.getByTestId('scroller'))
    expect(tooltip()).toHaveTextContent('Copy')
    expect(tooltip()).toHaveStyle({ top: '126px' })
    place.mockReturnValue(new DOMRect(0, 200, 20, 20))
    fireEvent.scroll(document)
    expect(tooltip()).toHaveStyle({ top: '226px' })
  })

  it('reads a title inside a shadow root, and the one around it when that says nothing new', () => {
    renderWithTooltip(<div data-testid="host" title="The file" />)
    const host = screen.getByTestId('host')
    const inner = document.createElement('span')
    inner.title = 'Line 4'
    host.attachShadow({ mode: 'open' }).append(inner)
    const over = () =>
      act(() => {
        inner.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, composed: true }))
        vi.advanceTimersByTime(TOOLTIP_OPEN_DELAY_MS)
      })
    over()
    expect(tooltip()).toHaveTextContent('Line 4')
    moveTo(screen.getByText('Elsewhere'))
    inner.textContent = 'Line 4'
    over()
    expect(tooltip()).toHaveTextContent('The file')
  })

  it('shows none over an open menu, and none for a touch', () => {
    renderWithTooltip([
      <Button key="menu" aria-label="Menu" title="Menu" aria-haspopup="menu" aria-expanded="true">
        <svg />
      </Button>,
      <div key="copy">{COPY}</div>,
    ])
    hover(button('Menu'))
    expect(tooltip()).toBeNull()
    moveTo(button('Copy'), 'touch')
    wait(TOOLTIP_OPEN_DELAY_MS)
    expect(tooltip()).toBeNull()
  })

  it('opens at once when Tab reaches the element, and not when code focuses it', async () => {
    vi.useRealTimers()
    const user = userEvent.setup()
    renderWithTooltip(COPY)
    act(() => button('Copy').focus())
    expect(tooltip()).toBeNull()
    act(() => button('Copy').blur())
    await user.tab()
    expect(tooltip()).toHaveTextContent('Copy')
    await user.tab()
    expect(tooltip()).toBeNull()
  })

  it('shows none when code moves focus after a Tab', () => {
    renderWithTooltip([<Button key="plain">Plain</Button>, <div key="copy">{COPY}</div>])
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => button('Plain').focus())
    act(() => button('Copy').focus())
    expect(tooltip()).toBeNull()
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.keyUp(document.body, { key: 'Tab' })
    act(() => button('Plain').focus())
    act(() => button('Copy').focus())
    expect(tooltip()).toBeNull()
  })
})
