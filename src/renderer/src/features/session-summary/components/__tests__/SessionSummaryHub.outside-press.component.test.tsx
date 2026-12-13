import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { renderHub, setupSessionSummaryHubHarness } from './session-summary-hub.test-harness'

/*
 * A transient Summary is a popover the user opened over the transcript. A press outside it only
 * closes it, as for a menu: the control under the pointer gets nothing, and the press on its own
 * toggle closes it without opening it again.
 */

function openTransientSummary() {
  fireEvent.click(screen.getByText('Session Summary toggle'))
  expect(screen.getByRole('complementary', { name: 'Session Summary' })).toBeInTheDocument()
}

/** A whole mouse press, as Chromium dispatches it. */
function press(target: Element) {
  fireEvent.pointerDown(target)
  fireEvent.mouseDown(target)
  fireEvent.pointerUp(target)
  fireEvent.mouseUp(target)
  fireEvent.click(target, { detail: 1 })
}

describe('a press outside the transient Summary', () => {
  beforeEach(() => {
    setupSessionSummaryHubHarness()
  })

  it('only closes it: the control under the pointer is not pressed', () => {
    const continueReply = vi.fn()
    renderHub({ autoHidden: true }, true)
    render(<Button onClick={continueReply}>Continue from here</Button>)
    openTransientSummary()

    press(screen.getByRole('button', { name: 'Continue from here' }))

    expect(screen.queryByRole('complementary', { name: 'Session Summary' })).toBeNull()
    expect(continueReply).not.toHaveBeenCalled()
    press(screen.getByRole('button', { name: 'Continue from here' }))
    expect(continueReply).toHaveBeenCalledOnce()
  })

  it('on its toggle closes it and leaves it closed', () => {
    renderHub({ autoHidden: true }, true)
    openTransientSummary()

    press(screen.getByText('Session Summary toggle'))

    expect(screen.queryByRole('complementary', { name: 'Session Summary' })).toBeNull()
  })

  it('inside it is left alone', () => {
    renderHub({ autoHidden: true }, true)
    openTransientSummary()

    press(screen.getByText('Changes'))

    expect(screen.getByRole('complementary', { name: 'Session Summary' })).toBeInTheDocument()
  })
})
