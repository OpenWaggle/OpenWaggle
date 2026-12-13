import { SessionId } from '@shared/types/brand'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import type { AgentInteractionEvent } from '../../lib/types-chat-row'
import { focusVisibleOnlyFromTheKeyboard } from '@/test-utils/mouse-focus'
import { AgentNotificationStack } from '../AgentNotificationStack'

/*
 * With four notices a 420 x 400 pop-out showed two large cards over the transcript, each scrolling
 * inside the stack, as a mouse over the stack opened it into all of them. A narrow or short chat
 * shows one notice, its message clamped to three lines with Show more.
 */
function errorNotice(id: string, timestamp: number, message = id) {
  return {
    type: 'agent_interaction_request',
    interaction: {
      interactionId: id,
      sessionId: SessionId('session-1'),
      runId: 'run-1',
      kind: 'notify',
      source: 'pi-ui',
      createdAt: 1,
      message,
      level: 'error',
    },
    timestamp,
  } satisfies AgentInteractionEvent
}

const E1 = errorNotice('e1', 4)
const FOUR = [E1, errorNotice('e2', 3), errorNotice('e3', 2), errorNotice('e4', 1)]

function stackIn(events: readonly AgentInteractionEvent[], small: boolean) {
  return (
    <ChatSurfaceSizeContext value={{ narrow: small, short: false }}>
      <AgentNotificationStack events={events} />
    </ChatSurfaceSizeContext>
  )
}

function renderStack(events: readonly AgentInteractionEvent[], small = true) {
  const { rerender, unmount } = render(stackIn(events, small))
  const stack = screen.getByLabelText('Agent notifications')
  return Object.assign(stack, {
    receive: (next: readonly AgentInteractionEvent[]) => rerender(stackIn(next, small)),
    unmount,
  })
}

const nextTask = () => act(() => new Promise((resolve) => setTimeout(resolve)))

/** Every notice message runs to `height` px in a box that shows 60: jsdom lays nothing out. */
function messagesRunTo(height: number) {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function measure(
    this: HTMLElement,
  ) {
    return this.hasAttribute('data-notification-message') ? height : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function measure(
    this: HTMLElement,
  ) {
    return this.hasAttribute('data-notification-message') ? 60 : 0
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the notices in a small chat', () => {
  // The layout check: in the main window at 800 x 600 and 125% the title wrapped to two lines and
  // the message's first line had 24px of its 25px.
  it('keep the compact title to one line, truncate and tracking-wider (the layout check measures it)', () => {
    const stack = renderStack(FOUR.slice(0, 1))

    expect(within(stack).getByText('Error notification')).toHaveClass('truncate', 'tracking-wider')
  })

  it('keep to one notice while a mouse is over them', () => {
    const stack = renderStack(FOUR)

    fireEvent.pointerEnter(stack, { pointerType: 'mouse' })

    expect(within(stack).getByText(/^e1$/)).toBeInTheDocument()
    expect(within(stack).queryByText(/^e2$/)).not.toBeInTheDocument()
    // On the card's last row, so the card stays inside the smallest transcript.
    expect(
      within(stack)
        .getByRole('button', { name: '3 more behind' })
        .closest('[data-notification-level]'),
    ).not.toBeNull()
  })

  it('bring the next notice to the front on "N more behind", one at a time, round to the first', () => {
    const stack = renderStack(FOUR)
    const next = () => fireEvent.click(within(stack).getByRole('button', { name: '3 more behind' }))

    next()
    expect(within(stack).getByText(/^e2$/)).toBeInTheDocument()
    expect(within(stack).queryByText(/^e1$/)).not.toBeInTheDocument()
    next()
    next()
    next()
    expect(within(stack).getByText(/^e1$/)).toBeInTheDocument()
  })

  // Each press mounted the next notice's card, and focus fell to the page.
  it('keep keyboard focus on "N more behind" as it brings each notice to the front', async () => {
    const user = userEvent.setup()
    const stack = renderStack(FOUR)
    within(stack).getByRole('button', { name: '3 more behind' }).focus()

    await user.keyboard('{Enter}')
    expect(within(stack).getByText(/^e2$/)).toBeInTheDocument()
    expect(within(stack).getByRole('button', { name: '3 more behind' })).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(within(stack).getByText(/^e3$/)).toBeInTheDocument()
    expect(within(stack).getByRole('button', { name: '3 more behind' })).toHaveFocus()
  })

  // After one press, a notice that arrived later stayed behind the one shown.
  it('bring a notice that arrives after "N more behind" to the front', () => {
    const stack = renderStack(FOUR.slice(0, 2))
    fireEvent.click(within(stack).getByRole('button', { name: '1 more behind' }))
    expect(within(stack).getByText(/^e2$/)).toBeInTheDocument()

    stack.receive([...FOUR.slice(0, 2), errorNotice('late', 9)])

    expect(within(stack).getByText(/^late$/)).toBeInTheDocument()
    expect(within(stack).getByRole('button', { name: '2 more behind' })).toBeInTheDocument()
  })

  // The arrival replaced the card under focus or a press, and focus fell to the page or the press
  // landed on the new card.
  it('keep the notice with keyboard focus in front when a notice arrives, until focus leaves', () => {
    const stack = renderStack(FOUR.slice(0, 1))
    within(stack).getByRole('button', { name: 'Dismiss error notification' }).focus()

    stack.receive([E1, errorNotice('late', 9)])
    expect(within(stack).getByText(/^e1$/)).toBeInTheDocument()
    expect(within(stack).getByRole('button', { name: 'Dismiss error notification' })).toHaveFocus()
    const dismiss = within(stack).getByRole('button', { name: 'Dismiss error notification' })
    act(() => dismiss.blur())

    expect(within(stack).getByText(/^late$/)).toBeInTheDocument()
  })

  // A notice dismissed from the keyboard unmounts with focus on its Dismiss, with no blur in jsdom,
  // and the hold kept its id: the next notice focused was not held.
  it('keep the next notice focused in front after the held one is dismissed from the keyboard', () => {
    const E2 = errorNotice('e2', 3)
    const stack = renderStack([E1, E2])
    within(stack).getByRole('button', { name: 'Dismiss error notification' }).focus()
    stack.receive([E2])

    within(stack).getByRole('button', { name: 'Dismiss error notification' }).focus()
    stack.receive([E2, errorNotice('late', 9)])

    expect(within(stack).getByText(/^e2$/)).toBeInTheDocument()
  })

  // The hold left by that Dismiss still said keyboard focus was in the card, so a press on the
  // next notice held it after the click, and a notice arriving then stayed behind it.
  it('bring an arriving notice in front of one pressed after the held one was dismissed from the keyboard', async () => {
    const stack = renderStack([E1, errorNotice('e2', 3)])
    within(stack).getByRole('button', { name: 'Dismiss error notification' }).focus()
    stack.receive([errorNotice('e2', 3)])
    fireEvent.pointerDown(within(stack).getByRole('button', { name: 'Dismiss error notification' }))
    fireEvent.pointerUp(document.body)
    await nextTask()

    stack.receive([errorNotice('e2', 3), errorNotice('late', 9)])

    expect(within(stack).getByText(/^late$/)).toBeInTheDocument()
  })

  it('remove the listeners a press adds to the page when the stack goes during the press', () => {
    const added = vi.spyOn(document, 'addEventListener')
    const stack = renderStack(FOUR.slice(0, 1))
    fireEvent.pointerDown(within(stack).getByRole('button', { name: 'Dismiss error notification' }))
    const signals = added.mock.calls
      .filter(([type]) => type === 'pointerup' || type === 'pointercancel')
      .map(([, , options]) => (typeof options === 'object' ? options.signal : undefined))

    stack.unmount()

    expect(signals).toHaveLength(2)
    expect(signals.every((signal) => signal?.aborted)).toBe(true)
  })

  it('clear the timer a released press leaves when the stack goes before it runs', () => {
    const stack = renderStack(FOUR.slice(0, 1))
    fireEvent.pointerDown(within(stack).getByRole('button', { name: 'Dismiss error notification' }))
    const timers = vi.spyOn(globalThis, 'setTimeout')
    fireEvent.pointerUp(document.body)
    const timer = timers.mock.results.at(-1)?.value
    const cleared = vi.spyOn(globalThis, 'clearTimeout')

    stack.unmount()

    expect(timer).toBeDefined()
    expect(cleared).toHaveBeenCalledWith(timer)
  })

  it('keep the notice under a press in front when a notice arrives, until the click after it', async () => {
    const stack = renderStack(FOUR.slice(0, 1))
    fireEvent.pointerDown(within(stack).getByRole('button', { name: 'Dismiss error notification' }))

    stack.receive([E1, errorNotice('late', 9)])
    fireEvent.pointerUp(document.body)
    expect(within(stack).getByText(/^e1$/)).toBeInTheDocument()
    await nextTask()

    expect(within(stack).getByText(/^late$/)).toBeInTheDocument()
  })

  it('bring an arriving notice in front of one that only a mouse press focused', () => {
    focusVisibleOnlyFromTheKeyboard()
    const stack = renderStack(FOUR.slice(0, 1))
    within(stack).getByRole('button', { name: 'Dismiss error notification' }).focus()

    stack.receive([E1, errorNotice('late', 9)])

    expect(within(stack).getByText(/^late$/)).toBeInTheDocument()
  })

  it('clamp a long message to three lines, with Show more for the whole of it', () => {
    messagesRunTo(200)
    const stack = renderStack([errorNotice('e1', 1, 'A long message')])
    const message = within(stack).getByText('A long message')
    // Three lines, not the cap a short chat sets on a message, which cut the third at 125%.
    expect(message).toHaveClass('line-clamp-3', 'max-h-none')
    expect(message).not.toHaveClass('overflow-y-auto')

    fireEvent.click(within(stack).getByRole('button', { name: 'Show more' }))

    expect(message).not.toHaveClass('line-clamp-3')
    expect(message).toHaveClass('max-h-none')
    expect(within(stack).getByRole('button', { name: 'Show less' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('offer no Show more for a message the clamp does not cut', () => {
    messagesRunTo(60)
    const stack = renderStack([errorNotice('e1', 1)])

    expect(within(stack).queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
  })
})

describe('the notices in a roomy chat', () => {
  it('scroll a long message inside its card, unclamped, as before', () => {
    messagesRunTo(200)
    const stack = renderStack([errorNotice('e1', 1, 'A long message')], false)

    expect(within(stack).getByText('A long message')).toHaveClass('overflow-y-auto')
    expect(within(stack).queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
  })
})

// The row of "N more behind" spans the stack, over the transcript, and took the taps meant for the
// message actions under it.
it('makes the row of "N more behind" pointer-events-none and its button pointer-events-auto, so taps pass the row (the layout check measures it)', () => {
  const stack = renderStack(FOUR, false)
  const button = within(stack).getByRole('button', { name: '1 more behind' })

  expect(button).toHaveClass('pointer-events-auto')
  expect(button.parentElement).toHaveClass('pointer-events-none')
})
