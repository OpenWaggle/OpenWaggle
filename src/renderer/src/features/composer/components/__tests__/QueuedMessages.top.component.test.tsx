import { SessionId } from '@shared/types/brand'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import {
  deliveringResizeObserver,
  forgetResizeObservers,
  resizeObservedTo,
} from '@/test-utils/delivering-resize-observer'
import { queueItem, snapshotOf } from '../../hooks/__tests__/queued-message-edit.test-support'
import { useComposerStore } from '../../state/composer-store'
import { useQueuedMessageEditStore } from '../../state/queued-message-edit-store'
import { QueuedMessages } from '../QueuedMessages'
import { nextFrame } from '@/test-utils/next-frame'

/*
 * In a 320 x 568 pop-out with touch the opened queue showed its heading and its last messages. The
 * dock's scroll starts at its end, so the first message, the next to send, sat under the pinned
 * heading, and a tap on its Edit paused the queue. It now starts at the first message, unless a
 * request opened above it shows first.
 */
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

const SESSION = SessionId('session-a')

/** Gives an element the box the app measured: jsdom lays nothing out. */
function place(element: Element, top: number, height: number) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 300, height))
}

/** The dock, 120px high and scrolled to its end, as a reversed dock starts. */
function scrollOf(dock: HTMLElement) {
  let scrollTop = 0
  Object.defineProperty(dock, 'scrollTop', {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value
    },
  })
  place(dock, 0, 120)
  return () => scrollTop
}

/**
 * The queue opened in a small chat's dock, below an opened request with its heading, an extension's
 * status widget, which is no card, or nothing.
 */
function renderInDock(above: boolean | 'status widget') {
  const requestAbove = above !== false
  render(
    <ChatSurfaceSizeContext value={{ narrow: true, short: false }}>
      <div style={{ overflowY: 'auto' }} data-testid="dock">
        <div>
          {above === true ? (
            <section data-testid="request">
              <p data-docked-header="">Needs decision</p>A request
            </section>
          ) : null}
          {above === 'status widget' ? (
            <section aria-label="Extension status widgets" data-testid="request">
              Extension status
            </section>
          ) : null}
          <QueuedMessages sessionId={SESSION} onSteer={vi.fn()} isStreaming onToast={vi.fn()} />
        </div>
      </div>
    </ChatSurfaceSizeContext>,
  )
  const dock = screen.getByTestId('dock')
  const scrolled = scrollOf(dock)
  const [first] = screen.getAllByRole('listitem')
  if (!first) throw new Error('no queued row')
  place(first, -100, 60)
  if (requestAbove) place(screen.getByTestId('request'), -160, 60)
  return {
    scrolled,
    setScrolled: (value: number) => {
      dock.scrollTop = value
    },
  }
}

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  useQueuedMessageEditStore.setState({ edits: {} })
  queueMock.snapshot = snapshotOf([
    queueItem({ id: 'first', text: 'first message' }),
    queueItem({ id: 'second', text: 'second message' }),
  ])
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  forgetResizeObservers()
})

describe('an opened queue in a small chat', () => {
  it('starts at its first message, the next to send, rather than at its last', async () => {
    const { scrolled } = renderInDock(false)

    await nextFrame()

    expect(scrolled()).toBe(-100)
  })

  // The layout check: opened where no message fitted, then the dock grew, and the queue stayed at
  // its end. Focus was on the toggle in its pinned line, which shows wherever the dock is.
  it('starts at its first message again when the dock grows with focus in its pinned row', async () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(120))
    const { scrolled, setScrolled } = renderInDock(false)
    await nextFrame()
    setScrolled(0)
    screen.getByRole('button', { name: /^Pause/ }).focus()

    resizeObservedTo(160)
    await nextFrame()

    expect(scrolled()).toBe(-100)
  })

  it('leaves the dock to a request opened above it, which shows first', async () => {
    const { scrolled } = renderInDock(true)

    await nextFrame()

    expect(scrolled()).toBe(0)
  })

  // A status widget counted as a card opened above: at 125% in a 420 x 400 pop-out the queue
  // opened on its second and third messages.
  it("starts at its first message below an extension's status widget, which is no card", async () => {
    const { scrolled } = renderInDock('status widget')

    await nextFrame()

    expect(scrolled()).toBe(-100)
  })
})
