import type { UIMessage } from '@shared/types/chat-ui'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatTranscriptSectionState } from '../../model'

const REQUEST_ANIMATION_FRAME_DELAY_MS = 16
const PROJECT_PATH = '/repo'

const apiMock = vi.hoisted(() => ({
  registerExtensionFrame: vi.fn((input: { readonly frameId: string }) =>
    Promise.resolve({
      frameUrl: `openwaggle-extension-frame://frame/frames/${encodeURIComponent(input.frameId)}/index.html`,
      registrationId: `registration-${input.frameId}`,
    }),
  ),
  unregisterExtensionFrame: vi.fn(() => Promise.resolve(undefined)),
}))

vi.mock('../ChatRowRenderer', () => ({
  ChatRowRenderer: ({ row }: { row: ChatRow }) => (
    <div>
      {row.type === 'message'
        ? row.message.parts.reduce(
            (text, part) => (part.type === 'text' ? `${text}${part.content}` : text),
            '',
          )
        : 'row-content'}
    </div>
  ),
}))

vi.mock('../WelcomeScreen', () => ({
  WelcomeScreen: () => <div>welcome</div>,
}))

vi.mock('@/shared/lib/cn', () => ({
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(' '),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: apiMock,
}))

import type { ChatRow, MessageChatRow } from '../../lib/types-chat-row'
import { ChatTranscript } from '../ChatTranscript'

function createTextMessage(id: string, role: UIMessage['role'], content: string) {
  return {
    id,
    role,
    parts: [{ type: 'text', content }],
  } satisfies UIMessage
}

function createMessageChatRow(message: UIMessage) {
  return {
    type: 'message',
    message,
    isStreaming: false,
    isRunActive: false,
    showTurnDivider: false,
  } satisfies MessageChatRow
}

function createSection(overrides: Partial<ChatTranscriptSectionState> = {}) {
  const defaultMessage = createTextMessage('msg-1', 'user', 'hello')

  const state: ChatTranscriptSectionState = {
    messages: [defaultMessage],
    isLoading: false,
    projectPath: PROJECT_PATH,
    worktreePath: null,
    workingPath: null,
    recentProjects: [],
    activeSessionId: null,
    turnsByAnchorNodeId: new Map(),
    onToggleTurnFold: () => {},
    onDismissInterruptedRun: () => {},
    chatRows: [createMessageChatRow(defaultMessage)],
    extensionRegistry: null,
    extensionProjectPaths: [],
    lastUserMessageId: 'msg-1',
    streamSignalVersion: 0,
    pendingSend: null,
    onPendingSendConsumed: vi.fn(),
    onOpenProject: vi.fn().mockResolvedValue(undefined),
    onSelectProjectPath: vi.fn(),
    onRetryText: vi.fn().mockResolvedValue(undefined),
    onOpenSettings: vi.fn(),
    onDismissError: vi.fn(),
    onBranchFromMessage: vi.fn(),
    onForkFromMessage: vi.fn(),
    onForkFromResponse: vi.fn(),
    copiesBlocked: false,
    onViewTurnDiff: vi.fn(),
    turnAnchorMessageIds: new Set<string>(),
    ...overrides,
  }
  return state
}

function configureScrollableElement(scroller: HTMLElement) {
  const clientHeight = 500
  let naturalScrollHeight = 1000
  let scrollTop = 500

  function getMaxScrollTop() {
    return Math.max(0, naturalScrollHeight - clientHeight)
  }

  function setClampedScrollTop(value: number) {
    scrollTop = Math.min(Math.max(0, value), getMaxScrollTop())
  }

  Object.defineProperty(scroller, 'scrollHeight', {
    get: () => naturalScrollHeight,
    configurable: true,
  })
  Object.defineProperty(scroller, 'clientHeight', {
    get: () => clientHeight,
    configurable: true,
  })
  Object.defineProperty(scroller, 'scrollTop', {
    get: () => scrollTop,
    set: setClampedScrollTop,
    configurable: true,
  })
  Object.defineProperty(scroller, 'scrollTo', {
    value: (options?: ScrollToOptions | number, y?: number) => {
      if (typeof options === 'number') {
        setClampedScrollTop(y ?? 0)
        return
      }
      setClampedScrollTop(options?.top ?? 0)
    },
    configurable: true,
  })

  return {
    setNaturalScrollHeight: (height: number) => {
      naturalScrollHeight = height
    },
    getScrollTop: () => scrollTop,
  }
}

describe('ChatTranscript pinned-turn scroll behavior', () => {
  beforeEach(() => {
    apiMock.registerExtensionFrame.mockClear()
    apiMock.unregisterExtensionFrame.mockClear()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )

    // jsdom does not implement scrollTo — stub it so the scroll hook doesn't crash
    if (!Element.prototype.scrollTo) {
      Element.prototype.scrollTo = vi.fn()
    }

    vi.useFakeTimers()
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) =>
      window.setTimeout(() => callback(performance.now()), REQUEST_ANIMATION_FRAME_DELAY_MS),
    )
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((handle) => {
      window.clearTimeout(handle)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('keeps a single non-overflowing row at the top', async () => {
    const { container } = render(
      <ChatTranscript
        section={createSection({
          lastUserMessageId: 'msg-1',
          chatRows: [createMessageChatRow(createTextMessage('msg-1', 'user', 'hello'))],
        })}
      />,
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(REQUEST_ANIMATION_FRAME_DELAY_MS)
    })

    const scroller = container.querySelector('[role="log"]')
    expect(scroller).toBeInstanceOf(HTMLElement)
    if (!(scroller instanceof HTMLElement)) {
      throw new Error('Expected transcript scroller')
    }
    expect(scroller.scrollTop).toBe(0)
  })

  it('data-user-message-id attribute is present on user message rows', async () => {
    // Single user row renders with the attribute
    const { container } = render(
      <ChatTranscript
        section={createSection({
          lastUserMessageId: 'msg-1',
          chatRows: [createMessageChatRow(createTextMessage('msg-1', 'user', 'hello'))],
        })}
      />,
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(REQUEST_ANIMATION_FRAME_DELAY_MS)
    })

    const userEl = container.querySelector('[data-user-message-id="msg-1"]')
    expect(userEl).not.toBeNull()
  })

  it('follows streaming text growth when the message count stays stable', async () => {
    const userMessage = createTextMessage('msg-1', 'user', 'hello')
    const assistantMessage = createTextMessage('msg-2', 'assistant', 'short')
    const { container, rerender } = render(
      <ChatTranscript
        section={createSection({
          isLoading: true,
          messages: [userMessage, assistantMessage],
          chatRows: [createMessageChatRow(userMessage), createMessageChatRow(assistantMessage)],
          lastUserMessageId: 'msg-1',
        })}
      />,
    )

    const scroller = container.querySelector('[role="log"]')
    if (!(scroller instanceof HTMLElement)) {
      throw new Error('Chat scroller not found')
    }
    const layout = configureScrollableElement(scroller)

    const updatedAssistantMessage = createTextMessage('msg-2', 'assistant', 'short '.repeat(60))
    layout.setNaturalScrollHeight(1200)
    rerender(
      <ChatTranscript
        section={createSection({
          isLoading: true,
          messages: [userMessage, updatedAssistantMessage],
          chatRows: [
            createMessageChatRow(userMessage),
            createMessageChatRow(updatedAssistantMessage),
          ],
          lastUserMessageId: 'msg-1',
        })}
      />,
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(REQUEST_ANIMATION_FRAME_DELAY_MS)
    })

    expect(layout.getScrollTop()).toBe(700)
  })

  it('[overflow-anchor:none] class is on the scroll container', () => {
    const { container } = render(<ChatTranscript section={createSection()} />)
    const scroller = container.querySelector('[role="log"]')
    expect(scroller?.className).toContain('[overflow-anchor:none]')
  })

  it('follows growth its rows ResizeObserver reports between commits', async () => {
    // A token re-renders only its bubble (B2); the observer on the rows must see them grow.
    class RecordingResizeObserver {
      readonly targets: Element[] = []
      readonly callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
        observers.push(this)
      }
      observe(target: Element) {
        this.targets.push(target)
      }
      unobserve() {}
      disconnect() {}
    }
    const observers: RecordingResizeObserver[] = []
    vi.stubGlobal('ResizeObserver', RecordingResizeObserver)
    const userMessage = createTextMessage('msg-1', 'user', 'hello')
    const assistantMessage = createTextMessage('msg-2', 'assistant', 'short')
    const { container } = render(
      <ChatTranscript
        section={createSection({
          isLoading: true,
          messages: [userMessage, assistantMessage],
          chatRows: [createMessageChatRow(userMessage), createMessageChatRow(assistantMessage)],
          lastUserMessageId: 'msg-1',
        })}
      />,
    )
    const scroller = container.querySelector('[role="log"]')
    const rows = container.querySelector('[data-chat-transcript-container]')?.firstElementChild
    if (!(scroller instanceof HTMLElement) || !(rows instanceof HTMLElement)) {
      throw new Error('Chat scroller not found')
    }
    expect(rows.parentElement?.className.split(' ')).toContain('shrink-0')
    const layout = configureScrollableElement(scroller)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(REQUEST_ANIMATION_FRAME_DELAY_MS)
    })

    layout.setNaturalScrollHeight(1200)
    const rowsObserver = observers.find((observer) => observer.targets.includes(rows))
    if (rowsObserver === undefined) throw new Error('Rows observer not found')
    act(() => rowsObserver.callback([], rowsObserver))

    expect(layout.getScrollTop()).toBe(700)
  })

  it('does not scroll when lastUserMessageId is null', async () => {
    const { container } = render(
      <ChatTranscript
        section={createSection({
          lastUserMessageId: null,
          messages: [],
          chatRows: [],
        })}
      />,
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(REQUEST_ANIMATION_FRAME_DELAY_MS)
    })

    // With no messages and not loading, the welcome screen renders
    const scroller = container.querySelector('[role="log"]')
    expect(scroller).toBeNull()
  })
})
