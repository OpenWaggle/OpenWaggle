import type { AgentLoopNotifyLevel } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useCallback } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import type { AgentInteractionEvent } from '../../lib/types-chat-row'
import { useAgentLoopEventStore } from '../../state/agent-loop-event-store'
import { AgentNotificationStack } from '../AgentNotificationStack'

const SESSION_ID = SessionId('session-1')

function notice(input: {
  readonly id: string
  readonly level: AgentLoopNotifyLevel
  readonly message?: string
  readonly timestamp?: number
}) {
  return {
    type: 'agent_interaction_request',
    interaction: {
      interactionId: input.id,
      sessionId: SESSION_ID,
      runId: 'run-1',
      kind: 'notify',
      source: 'pi-ui',
      createdAt: 1,
      message: input.message ?? input.id,
      level: input.level,
    },
    timestamp: input.timestamp ?? 1,
  } satisfies AgentInteractionEvent
}

function focusWindow(focused: boolean) {
  vi.spyOn(document, 'hasFocus').mockReturnValue(focused)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(focused ? 'visible' : 'hidden')
}

function StoredNotificationStack() {
  const events = useAgentLoopEventStore(
    (state) => state.sessionsById.get(SESSION_ID)?.interactionEvents ?? [],
  )
  const dismissNotification = useAgentLoopEventStore((state) => state.dismissNotification)
  const onDismiss = useCallback(
    (interactionId: string) => dismissNotification(SESSION_ID, interactionId),
    [dismissNotification],
  )
  return <AgentNotificationStack events={events} onDismiss={onDismiss} />
}

describe('AgentNotificationStack', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    focusWindow(true)
    useAgentLoopEventStore.setState({ sessionsById: new Map() })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('renders a notification with its severity label and message', () => {
    render(
      <AgentNotificationStack
        events={[notice({ id: 'n1', level: 'info', message: 'Ponytail loaded: full' })]}
      />,
    )

    // Scoped to the visible stack: the always-present announcer carries the same message, which is
    // the point of it, so an unscoped query would match twice.
    const stack = screen.getByLabelText('Agent notifications')
    expect(within(stack).getByText('Notification')).toBeInTheDocument()
    expect(within(stack).getByText('Ponytail loaded: full')).toBeInTheDocument()
  })

  // In a 400px high Session pop-out a long notice covered the composer until it was dismissed.
  it('scrolls a long message inside its card', () => {
    render(<AgentNotificationStack events={[notice({ id: 'n1', level: 'warning' })]} />)

    const message = within(screen.getByLabelText('Agent notifications')).getByText('n1')
    expect(message).toHaveAttribute('data-notification-message')
    expect(message).toHaveClass('overflow-y-auto')
  })

  it('lets an informational notice go after five seconds of focused time', () => {
    render(<AgentNotificationStack events={[notice({ id: 'n1', level: 'info' })]} />)

    expect(screen.getByText('Notification')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(5000)
    })

    expect(screen.queryByText('Notification')).not.toBeInTheDocument()
  })

  it('keeps an error until it is dismissed', () => {
    render(<AgentNotificationStack events={[notice({ id: 'e1', level: 'error' })]} />)

    act(() => {
      vi.advanceTimersByTime(60_000)
    })

    expect(screen.getByText('Error notification')).toBeInTheDocument()
  })

  it('does not resurrect a dismissed error after the stack remounts', () => {
    useAgentLoopEventStore.getState().applyEvent(SESSION_ID, notice({ id: 'e1', level: 'error' }))
    const view = render(<StoredNotificationStack />)

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss error notification' }))
    expect(screen.queryByText('Error notification')).not.toBeInTheDocument()
    view.unmount()
    render(<StoredNotificationStack />)

    expect(screen.queryByText('Error notification')).not.toBeInTheDocument()
  })

  it('does not run the clock while the window is unfocused', () => {
    // A notice must not expire unwatched. T3 Code counts visible, focused time only, and this is
    // the behaviour that makes an auto-dismissing error banner safe.
    focusWindow(false)
    render(<AgentNotificationStack events={[notice({ id: 'n1', level: 'info' })]} />)

    act(() => {
      vi.advanceTimersByTime(30_000)
    })

    expect(screen.getByText('Notification')).toBeInTheDocument()
  })

  it('resumes the clock when the window regains focus', () => {
    focusWindow(false)
    render(<AgentNotificationStack events={[notice({ id: 'n1', level: 'info' })]} />)

    act(() => {
      vi.advanceTimersByTime(30_000)
    })

    focusWindow(true)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    act(() => {
      vi.advanceTimersByTime(5000)
    })

    expect(screen.queryByText('Notification')).not.toBeInTheDocument()
  })

  it('does not restart one notice’s clock when another arrives', () => {
    // The regression this guards: timers keyed to the array meant every new event restarted every
    // visible clock, so informational notices never expired during a busy run.
    const { rerender } = render(
      <AgentNotificationStack events={[notice({ id: 'n1', level: 'info' })]} />,
    )

    act(() => {
      vi.advanceTimersByTime(4000)
    })

    rerender(
      <AgentNotificationStack
        events={[notice({ id: 'n1', level: 'info' }), notice({ id: 'n2', level: 'info' })]}
      />,
    )

    act(() => {
      vi.advanceTimersByTime(1100)
    })

    // Scoped to the visible stack: the announcer also carries the newest message.
    const stack = screen.getByLabelText('Agent notifications')
    expect(within(stack).queryByText(/^n1$/)).not.toBeInTheDocument()
    expect(within(stack).getByText(/^n2$/)).toBeInTheDocument()
  })

  it('expires a notice queued behind the visible slots instead of surfacing it later', () => {
    // Overflowed notices used to have no clock at all, so they appeared seconds later once the
    // visible ones went, which is the opposite of ephemeral.
    render(
      <AgentNotificationStack
        events={[
          notice({ id: 'n1', level: 'info', timestamp: 4 }),
          notice({ id: 'n2', level: 'info', timestamp: 3 }),
          notice({ id: 'n3', level: 'info', timestamp: 2 }),
          notice({ id: 'n4', level: 'info', timestamp: 1 }),
        ]}
      />,
    )

    expect(screen.queryByText(/^n4$/)).not.toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(5000)
    })

    expect(screen.queryByText(/^n4$/)).not.toBeInTheDocument()
    expect(screen.queryByText(/^n1$/)).not.toBeInTheDocument()
  })

  it('keeps the overflow control focused so a keyboard user can collapse the stack', () => {
    render(
      <AgentNotificationStack
        events={[
          notice({ id: 'e1', level: 'error', timestamp: 4 }),
          notice({ id: 'e2', level: 'error', timestamp: 3 }),
          notice({ id: 'e3', level: 'error', timestamp: 2 }),
          notice({ id: 'e4', level: 'error', timestamp: 1 }),
        ]}
      />,
    )
    const stack = screen.getByLabelText('Agent notifications')
    const expand = within(stack).getByRole('button', { name: '1 more behind' })
    expand.focus()

    fireEvent.click(expand, { detail: 0 })

    const collapse = within(stack).getByRole('button', { name: 'Show fewer notices' })
    expect(collapse).toHaveAttribute('aria-expanded', 'true')
    expect(collapse).toHaveFocus()
    expect(within(stack).getByText(/^e4$/)).toBeInTheDocument()

    fireEvent.click(collapse, { detail: 0 })

    expect(within(stack).getByRole('button', { name: '1 more behind' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(within(stack).queryByText(/^e4$/)).not.toBeInTheDocument()
  })

  it('fronts an error even when informational notices arrived later', () => {
    render(
      <AgentNotificationStack
        events={[
          notice({ id: 'e1', level: 'error', timestamp: 1 }),
          notice({ id: 'n1', level: 'info', timestamp: 2 }),
          notice({ id: 'n2', level: 'info', timestamp: 3 }),
          notice({ id: 'n3', level: 'info', timestamp: 4 }),
        ]}
      />,
    )

    const rendered = screen.getAllByText(/notification|Notification/i)
    expect(rendered[0]).toHaveTextContent('Error notification')
  })

  it('announces from a region that was already present', () => {
    // The announcer must pre-exist the notice. A live region added in the same commit as its text is
    // not announced, so asserting `aria-live` on the stack itself was green while nothing was said.
    const { container, rerender } = render(<AgentNotificationStack events={[]} />)

    const announcer = container.querySelector('[role="status"]')
    expect(announcer).toHaveAttribute('aria-live', 'polite')
    expect(announcer).toHaveTextContent('')

    rerender(
      <AgentNotificationStack
        events={[notice({ id: 'n1', level: 'info', message: 'Ponytail loaded: full' })]}
      />,
    )

    expect(container.querySelector('[role="status"]')).toBe(announcer)
    expect(announcer).toHaveTextContent('Ponytail loaded: full')
  })

  it('holds a notice while the pointer is on the stack', () => {
    // Hovering is the strongest signal a notice is being read, and there is no history to recover it
    // from once it expires.
    render(<AgentNotificationStack events={[notice({ id: 'n1', level: 'info' })]} />)

    const stack = screen.getByLabelText('Agent notifications')
    fireEvent.pointerEnter(stack, { pointerType: 'mouse' })

    act(() => {
      vi.advanceTimersByTime(6000)
    })

    expect(within(stack).getByText('Notification')).toBeInTheDocument()
  })

  // A narrow chat shows the newest notice, and how many wait behind it.
  it('shows one notice in a narrow chat, and how many more wait', () => {
    render(
      <ChatSurfaceSizeContext value={{ narrow: true, short: false }}>
        <AgentNotificationStack
          events={[
            notice({ id: 'e1', level: 'error', timestamp: 3 }),
            notice({ id: 'e2', level: 'error', timestamp: 2 }),
            notice({ id: 'e3', level: 'error', timestamp: 1 }),
          ]}
        />
      </ChatSurfaceSizeContext>,
    )

    const stack = screen.getByLabelText('Agent notifications')
    expect(within(stack).getByText(/^e1$/)).toBeInTheDocument()
    expect(within(stack).queryByText(/^e2$/)).not.toBeInTheDocument()
    expect(within(stack).getByRole('button', { name: '2 more behind' })).toBeInTheDocument()
  })

  // A touch enters the stack just before its tap, which expanded it, and the tap on "N more behind"
  // then folded it back.
  it('opens on a tap of "N more behind"', () => {
    render(
      <ChatSurfaceSizeContext value={{ narrow: true, short: false }}>
        <AgentNotificationStack
          events={[
            notice({ id: 'e1', level: 'error', timestamp: 2 }),
            notice({ id: 'e2', level: 'error', timestamp: 1 }),
          ]}
        />
      </ChatSurfaceSizeContext>,
    )
    const stack = screen.getByLabelText('Agent notifications')

    fireEvent.pointerEnter(stack, { pointerType: 'touch' })
    fireEvent.click(within(stack).getByRole('button', { name: '1 more behind' }))

    expect(within(stack).getByText(/^e2$/)).toBeInTheDocument()
  })

  it('opens while a mouse is over it', () => {
    render(
      <AgentNotificationStack
        events={[1, 2, 3, 4].map((n) =>
          notice({ id: `e${String(n)}`, level: 'error', timestamp: 5 - n }),
        )}
      />,
    )
    const stack = screen.getByLabelText('Agent notifications')

    fireEvent.pointerEnter(stack, { pointerType: 'mouse' })

    expect(within(stack).getByText(/^e4$/)).toBeInTheDocument()
  })

  it('renders nothing when there are no notifications', () => {
    render(<AgentNotificationStack events={[]} />)

    expect(screen.queryByLabelText('Agent notifications')).not.toBeInTheDocument()
  })
})
