import { SessionId } from '@shared/types/brand'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import type { AgentInteractionEvent } from '../../lib/types-chat-row'
import { AgentNotificationStack } from '../AgentNotificationStack'

function errorNotice(id: string, timestamp: number) {
  return {
    type: 'agent_interaction_request',
    interaction: {
      interactionId: id,
      sessionId: SessionId('session-1'),
      runId: 'run-1',
      kind: 'notify',
      source: 'pi-ui',
      createdAt: 1,
      message: id,
      level: 'error',
    },
    timestamp,
  } satisfies AgentInteractionEvent
}

/** The stack beside the composer's input, as the chat holds them, in a chat `small` or not. */
function chat(events: readonly AgentInteractionEvent[], small: boolean) {
  return (
    <ChatSurfaceSizeContext value={{ narrow: small, short: false }}>
      <AgentNotificationStack events={events} />
      <form data-chat-composer-form="">
        <div aria-label="Message input" contentEditable role="textbox" tabIndex={0} />
      </form>
    </ChatSurfaceSizeContext>
  )
}

function renderStack(events: readonly AgentInteractionEvent[], small: boolean) {
  render(chat(events, small))
  return screen.getByLabelText('Agent notifications')
}

const dismissButtons = (stack: HTMLElement) =>
  within(stack).getAllByRole('button', { name: 'Dismiss error notification' })

// The focused Dismiss went with its notice, and focus fell to the page's body: Tab then started
// again at the window's top.
it('moves focus from a Dismiss pressed from the keyboard to the next notice Dismiss', () => {
  const stack = renderStack([errorNotice('e1', 2), errorNotice('e2', 1)], true)
  const [front] = dismissButtons(stack)
  front?.focus()

  fireEvent.click(front ?? document.body, { detail: 0 })

  expect(within(stack).getByText(/^e2$/)).toBeInTheDocument()
  expect(dismissButtons(stack)[0]).toHaveFocus()
})

it('moves focus to the Dismiss that takes the place of one dismissed from the keyboard, in a roomy chat', () => {
  const stack = renderStack(
    [errorNotice('e1', 3), errorNotice('e2', 2), errorNotice('e3', 1)],
    false,
  )
  const second = dismissButtons(stack)[1]
  second?.focus()

  fireEvent.click(second ?? document.body, { detail: 0 })

  expect(within(stack).queryByText(/^e2$/)).toBeNull()
  expect(dismissButtons(stack)[1]).toHaveFocus()
})

it('moves focus on from a keyboard Dismiss when the notices arrive after the chat opened', () => {
  const { rerender } = render(chat([], true))
  rerender(chat([errorNotice('e1', 2), errorNotice('e2', 1)], true))
  const stack = screen.getByLabelText('Agent notifications')
  const [front] = dismissButtons(stack)
  front?.focus()

  fireEvent.click(front ?? document.body, { detail: 0 })

  expect(dismissButtons(stack)[0]).toHaveFocus()
})

it('moves focus to the composer when the last notice is dismissed from the keyboard', () => {
  const stack = renderStack([errorNotice('e1', 1)], true)
  const [only] = dismissButtons(stack)
  only?.focus()

  fireEvent.click(only ?? document.body, { detail: 0 })

  expect(screen.queryByLabelText('Agent notifications')).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Message input' })).toHaveFocus()
})

it('leaves focus where it is when a pointer dismisses a notice', () => {
  const stack = renderStack([errorNotice('e1', 1)], true)
  const [only] = dismissButtons(stack)

  fireEvent.click(only ?? document.body, { detail: 1 })

  expect(screen.getByRole('textbox', { name: 'Message input' })).not.toHaveFocus()
})
