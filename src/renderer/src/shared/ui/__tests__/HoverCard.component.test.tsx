import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '../Button'
import { HoverCard } from '../HoverCard'

const OPEN_DELAY_MS = 350
const CLOSE_DELAY_MS = 200

function renderCard() {
  const onAction = vi.fn()
  render(
    <div>
      <HoverCard
        label="Linked to this session"
        trigger={(props) => (
          <Button {...props} variant="unstyled">
            PR
          </Button>
        )}
      >
        {(close) => (
          <Button
            variant="unstyled"
            onClick={() => {
              onAction()
              close()
            }}
          >
            Open the request
          </Button>
        )}
      </HoverCard>
      <Button variant="unstyled">Elsewhere</Button>
    </div>,
  )
  return { onAction, trigger: screen.getByRole('button', { name: 'PR' }) }
}

const card = () => screen.queryByRole('group', { name: 'Linked to this session' })
const openCard = () => screen.getByRole('group', { name: 'Linked to this session' })

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

describe('HoverCard', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('opens once the pointer rests on the trigger, beside it in the top layer', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.dataset.qa === 'hover-card'
        ? new DOMRect(0, 0, 320, 200)
        : new DOMRect(200, 100, 20, 20)
    })
    const { trigger } = renderCard()

    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' })
    wait(OPEN_DELAY_MS - 1)
    expect(card()).toBeNull()
    wait(1)

    const panel = card()
    expect(panel).toHaveAttribute('popover', 'manual')
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(trigger).toHaveAttribute('aria-controls', panel?.id)
    // Right of the trigger (200 + 20 + 4), top edges aligned.
    expect(panel).toHaveStyle({ position: 'fixed', left: '224px', top: '100px' })
  })

  it('does not open for a pointer that only passes over the trigger', () => {
    const { trigger } = renderCard()
    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' })
    wait(OPEN_DELAY_MS / 2)
    fireEvent.pointerLeave(trigger)
    wait(OPEN_DELAY_MS)
    expect(card()).toBeNull()
  })

  it('stays open while the pointer crosses into the card, and closes after it leaves', () => {
    const { trigger } = renderCard()
    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' })
    wait(OPEN_DELAY_MS)

    fireEvent.pointerLeave(trigger)
    wait(CLOSE_DELAY_MS / 2)
    // The card lives inside the trigger's container, so entering it re-enters the container.
    fireEvent.pointerEnter(openCard(), { pointerType: 'mouse' })
    wait(CLOSE_DELAY_MS)
    expect(card()).not.toBeNull()

    fireEvent.pointerLeave(openCard())
    wait(CLOSE_DELAY_MS)
    expect(card()).toBeNull()
  })

  it('ignores touch, which has no hover', () => {
    const { trigger } = renderCard()
    fireEvent.pointerEnter(trigger, { pointerType: 'touch' })
    wait(OPEN_DELAY_MS)
    expect(card()).toBeNull()
  })

  it('opens on keyboard focus, reaches its links with Tab, and Escape returns focus to the trigger', () => {
    const { trigger } = renderCard()
    act(() => trigger.focus())
    expect(card()).not.toBeNull()

    const link = screen.getByRole('button', { name: 'Open the request' })
    // Tab order follows the DOM: the card comes right after its trigger.
    expect(trigger.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    act(() => link.focus())
    expect(card()).not.toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(card()).toBeNull()
    expect(trigger).toHaveFocus()
    // The focus Escape gave back does not open the card again.
    expect(card()).toBeNull()
  })

  it('closes when focus leaves it for the rest of the page', () => {
    const { trigger } = renderCard()
    act(() => trigger.focus())
    expect(card()).not.toBeNull()
    act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus())
    expect(card()).toBeNull()
  })

  it('stays open after a press until a second press or a press elsewhere', () => {
    const { trigger } = renderCard()
    fireEvent.pointerDown(trigger)
    act(() => trigger.focus())
    // The press's focus alone opens nothing; the click does.
    expect(card()).toBeNull()
    fireEvent.click(trigger)
    expect(card()).not.toBeNull()

    // Pinned: leaving with the pointer does not close it.
    fireEvent.pointerLeave(trigger)
    wait(CLOSE_DELAY_MS)
    expect(card()).not.toBeNull()

    fireEvent.click(trigger)
    expect(card()).toBeNull()

    fireEvent.click(trigger)
    expect(card()).not.toBeNull()
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Elsewhere' }))
    expect(card()).toBeNull()
  })

  it('gives its content a close for an action that leaves the card', () => {
    const { trigger, onAction } = renderCard()
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: 'Open the request' }))
    expect(onAction).toHaveBeenCalledOnce()
    expect(card()).toBeNull()
  })

  it('keeps a right-click inside the card from reaching the row around it', () => {
    const onRowMenu = vi.fn()
    render(
      <div onContextMenu={onRowMenu}>
        <HoverCard
          label="Linked"
          trigger={(props) => (
            <Button {...props} variant="unstyled">
              PR
            </Button>
          )}
        >
          {() => <p>Card</p>}
        </HoverCard>
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'PR' }))
    fireEvent.contextMenu(screen.getByText('Card'))
    expect(onRowMenu).not.toHaveBeenCalled()
  })
})
