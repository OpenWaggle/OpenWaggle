import { fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { useFoldDoubleClickGuard } from '../useFoldDoubleClickGuard'

/*
 * A real double-click on a fold toggle dismissed a queued message, or started a summary, with its
 * second click, as the toggle's card had moved what was under the pointer; and on the opened card's
 * toggle, in the same place, it opened the card and folded it again. A double-click elsewhere soon
 * after a toggle lost its second click.
 */
function Dock({ onFold, onDismiss }: { onFold: () => void; onDismiss: () => void }) {
  const dockRef = useRef<HTMLDivElement>(null)
  useFoldDoubleClickGuard(dockRef)
  return (
    <>
      <Button>Outside</Button>
      <div ref={dockRef}>
        <Button data-docked-fold-toggle="" onClick={onFold}>
          Show queued messages
        </Button>
        <Button onClick={onDismiss}>Dismiss</Button>
      </div>
    </>
  )
}

function renderDock() {
  const onFold = vi.fn()
  const onDismiss = vi.fn()
  render(<Dock onDismiss={onDismiss} onFold={onFold} />)
  const toggle = screen.getByRole('button', { name: 'Show queued messages' })
  const dismiss = screen.getByRole('button', { name: 'Dismiss' })
  return { onFold, onDismiss, toggle, dismiss }
}

/** Clicks `targets` in turn as one chain: the system counts them 1, 2, 3 and so on. */
function clickChain(...targets: readonly HTMLElement[]) {
  for (const [index, target] of targets.entries()) {
    fireEvent.click(target, { detail: index + 1 })
  }
}

describe('a double-click that starts on a fold toggle', () => {
  it('does not activate the control the second click lands on', () => {
    const { onFold, onDismiss, toggle, dismiss } = renderDock()

    clickChain(toggle, dismiss)

    expect(onFold).toHaveBeenCalledTimes(1)
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('toggles the card once when the second click lands on a toggle again', () => {
    const { onFold, toggle } = renderDock()

    clickChain(toggle, toggle)

    expect(onFold).toHaveBeenCalledTimes(1)
  })

  it('lets no later click of the chain through, however many', () => {
    const { onFold, onDismiss, toggle, dismiss } = renderDock()

    clickChain(toggle, dismiss, toggle, dismiss, dismiss)

    expect(onFold).toHaveBeenCalledTimes(1)
    expect(onDismiss).not.toHaveBeenCalled()
  })
})

/*
 * A chain's first click does not always reach the page (on macOS, the click that brings an inactive
 * window forward). The chain's next click, with `detail` 2, was dropped anywhere in the window when
 * the last click the page saw was on a toggle, however long ago.
 */
describe('a later click whose chain began where the page could not see it', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('reaches its control once the window has lost focus since the toggle', () => {
    const { onDismiss, toggle, dismiss } = renderDock()

    clickChain(toggle)
    fireEvent.blur(window)
    fireEvent.click(dismiss, { detail: 2 })

    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('reaches its control when the toggle was clicked more than a second before', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000)
    const { onDismiss, toggle, dismiss } = renderDock()

    clickChain(toggle)
    now.mockReturnValue(2_500)
    fireEvent.click(dismiss, { detail: 2 })

    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('is still held back within a second of the toggle, the window focused', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000)
    const { onDismiss, toggle, dismiss } = renderDock()

    clickChain(toggle)
    now.mockReturnValue(1_400)
    fireEvent.click(dismiss, { detail: 2 })

    expect(onDismiss).not.toHaveBeenCalled()
  })
})

describe('other clicks in the dock', () => {
  it('lets a single click on another control through', () => {
    const { onDismiss, toggle, dismiss } = renderDock()

    clickChain(toggle)
    clickChain(dismiss)

    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('lets a double-click that starts elsewhere through, soon after a toggle', () => {
    const { onDismiss, toggle, dismiss } = renderDock()

    clickChain(toggle)
    clickChain(dismiss, dismiss)

    expect(onDismiss).toHaveBeenCalledTimes(2)
  })

  it('lets a double-click that starts outside the dock through', () => {
    const { onDismiss, toggle, dismiss } = renderDock()

    clickChain(toggle)
    clickChain(screen.getByRole('button', { name: 'Outside' }), dismiss)

    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('lets a keyboard click through after a toggle', () => {
    const { onDismiss, toggle, dismiss } = renderDock()

    clickChain(toggle, toggle)
    fireEvent.click(dismiss, { detail: 0 })

    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})

/*
 * A second click slower than the system's double-click time is a chain of its own. A question opened
 * above an opened queue put a choice where its Answer line's toggle was, and a click 700 ms after
 * Answer checked that choice.
 */
describe('a slower click on what moved under the toggle', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** The toggle 100 x 40 at the dock's top, clicked at its centre one second into the page. */
  function clickToggleAt1s() {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000)
    const dock = renderDock()
    vi.spyOn(dock.toggle, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 40))
    fireEvent.click(dock.toggle, { detail: 1, clientX: 50, clientY: 20 })
    return { ...dock, now }
  }

  it('reaches nothing within a second of the toggle, its press included', () => {
    const { onDismiss, dismiss, now } = clickToggleAt1s()
    now.mockReturnValue(1_700)

    expect(fireEvent.pointerDown(dismiss, { clientX: 50, clientY: 20 })).toBe(false)
    expect(fireEvent.mouseDown(dismiss, { clientX: 50, clientY: 20 })).toBe(false)
    fireEvent.click(dismiss, { detail: 1, clientX: 50, clientY: 20 })

    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('reaches its control more than a second after the toggle', () => {
    const { onDismiss, dismiss, now } = clickToggleAt1s()
    now.mockReturnValue(2_100)

    expect(fireEvent.mouseDown(dismiss, { clientX: 50, clientY: 20 })).toBe(true)
    fireEvent.click(dismiss, { detail: 1, clientX: 50, clientY: 20 })

    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('reaches its control outside the box the toggle had', () => {
    const { onDismiss, dismiss, now } = clickToggleAt1s()
    now.mockReturnValue(1_300)

    fireEvent.click(dismiss, { detail: 1, clientX: 50, clientY: 60 })

    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  // The held-back click starts a chain the system goes on counting: 400 ms later its click is the
  // second of that chain, which did not begin on a toggle.
  it('reaches its control more than a second after the toggle, past clicks held back', () => {
    const { onDismiss, dismiss, now } = clickToggleAt1s()
    now.mockReturnValue(1_700)
    fireEvent.click(dismiss, { detail: 1, clientX: 50, clientY: 20 })
    now.mockReturnValue(2_100)

    fireEvent.click(dismiss, { detail: 2, clientX: 50, clientY: 20 })

    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it("holds back the held-back click's next one while the toggle's second lasts", () => {
    const { onDismiss, dismiss, now } = clickToggleAt1s()
    now.mockReturnValue(1_700)
    fireEvent.click(dismiss, { detail: 1, clientX: 50, clientY: 20 })
    now.mockReturnValue(1_900)

    fireEvent.click(dismiss, { detail: 2, clientX: 50, clientY: 20 })

    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('lets every later click of the chain a held-back click started reach its control', () => {
    const { onDismiss, dismiss, now } = clickToggleAt1s()
    now.mockReturnValue(1_700)
    fireEvent.click(dismiss, { detail: 1, clientX: 50, clientY: 20 })

    // When each later click of that chain comes, and its click count.
    const later: readonly (readonly [number, number])[] = [
      [2_100, 2],
      [2_500, 3],
      [2_900, 4],
    ]
    for (const [at, detail] of later) {
      now.mockReturnValue(at)
      fireEvent.click(dismiss, { detail, clientX: 50, clientY: 20 })
    }

    expect(onDismiss).toHaveBeenCalledTimes(3)
  })

  it('lets a fold toggle there act again', () => {
    const { onFold, toggle, now } = clickToggleAt1s()
    now.mockReturnValue(1_700)

    fireEvent.click(toggle, { detail: 1, clientX: 50, clientY: 20 })

    expect(onFold).toHaveBeenCalledTimes(2)
  })
})

describe('a held Enter on a fold toggle', () => {
  it('acts on its first press only, not at the key-repeat rate', () => {
    const { toggle, dismiss } = renderDock()

    expect(fireEvent.keyDown(toggle, { key: 'Enter' })).toBe(true)
    expect(fireEvent.keyDown(toggle, { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(dismiss, { key: 'Enter', repeat: true })).toBe(true)
  })
})
