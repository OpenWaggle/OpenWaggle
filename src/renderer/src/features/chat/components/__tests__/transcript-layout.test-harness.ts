import { SessionBranchId, SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import { vi } from 'vitest'
import type { ChatRow, MessageChatRow } from '../../lib/types-chat-row'
import type { ChatTranscriptSectionState } from '../../model'

export const CLIENT_HEIGHT = 500
const ROW_KEY_ATTRIBUTE = 'data-transcript-row-key'
const OVERRIDDEN = [
  'scrollHeight',
  'clientHeight',
  'offsetHeight',
  'scrollTop',
  'scrollBy',
] as const

/**
 * Block layout for the transcript in jsdom: rows stack in DOM order with known heights, the end
 * space takes its inline height, and the scroller clamps `scrollTop` like a browser does. Like a
 * browser, a write or a clamp queues one `scroll` event, which `flushScroll` delivers. A smooth
 * `scrollBy` moves nothing by itself: `glideBy` and `finishGlide` are the browser's steps.
 *
 * `rowLeft` is where the conversation frames start from the scroller's left edge: the gutter the
 * prompt rail needs (ADR 0075). The default leaves none.
 *
 * Returns a `restore` that puts jsdom's own property descriptors back.
 */
export function installLayout(options: { readonly rowLeft?: number } = {}) {
  const heights = new Map<string, number>()
  let clientHeight = CLIENT_HEIGHT
  let rawScrollTop = 0
  let scrollPending = false
  /** What is left of the smooth scroll the page asked for, in pixels. */
  let glideLeft = 0

  const scroller = () => document.querySelector<HTMLElement>('[role="log"]')
  const endSpace = () => document.querySelector<HTMLElement>('[data-transcript-end-space]')
  const rowElements = () =>
    Array.from(document.querySelectorAll<HTMLElement>(`[${ROW_KEY_ATTRIBUTE}]`))
  const rowHeight = (element: HTMLElement) =>
    heights.get(element.getAttribute(ROW_KEY_ATTRIBUTE) ?? '') ?? 100
  const endSpaceHeight = () => Number.parseFloat(endSpace()?.style.height ?? '') || 0
  const scrollHeight = () =>
    rowElements().reduce((sum, element) => sum + rowHeight(element), 0) + endSpaceHeight()
  const maxScrollTop = () => Math.max(0, scrollHeight() - clientHeight)
  const scrollTop = () => {
    const clamped = Math.min(Math.max(0, rawScrollTop), maxScrollTop())
    if (clamped !== rawScrollTop) {
      rawScrollTop = clamped
      scrollPending = true
    }
    return rawScrollTop
  }
  const rect = (top: number, height: number, left = 0) => new DOMRect(left, top, 800, height)

  const originals = OVERRIDDEN.map(
    (property) =>
      [property, Object.getOwnPropertyDescriptor(HTMLElement.prototype, property)] as const,
  )
  const boundingRect = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this === scroller()) return rect(0, CLIENT_HEIGHT)
      if (this.hasAttribute(ROW_KEY_ATTRIBUTE)) {
        let offset = 0
        for (const element of rowElements()) {
          if (element === this) {
            return rect(offset - scrollTop(), rowHeight(element), options.rowLeft)
          }
          offset += rowHeight(element)
        }
      }
      // The transcript's other frames (its top edge, extension surfaces) start where rows do.
      if (this.hasAttribute('data-chat-content-frame')) return rect(0, 0, options.rowLeft)
      return rect(0, 0)
    })
  function define(property: (typeof OVERRIDDEN)[number], descriptor: PropertyDescriptor) {
    Object.defineProperty(HTMLElement.prototype, property, { configurable: true, ...descriptor })
  }
  define('scrollHeight', {
    get(this: HTMLElement) {
      return this === scroller() ? scrollHeight() : 0
    },
  })
  define('clientHeight', {
    get(this: HTMLElement) {
      return this === scroller() ? clientHeight : 0
    },
  })
  define('offsetHeight', {
    get(this: HTMLElement) {
      return this === endSpace() ? endSpaceHeight() : 0
    },
  })
  define('scrollTop', {
    get(this: HTMLElement) {
      return this === scroller() ? scrollTop() : 0
    },
    set(this: HTMLElement, value: number) {
      if (this !== scroller()) return
      const previous = scrollTop()
      rawScrollTop = value
      if (scrollTop() !== previous) scrollPending = true
    },
  })

  define('scrollBy', {
    value(this: HTMLElement, options: ScrollToOptions) {
      if (this === scroller()) glideLeft = options.top ?? 0
    },
  })

  /** A move the browser makes and reports, which no write of the page's caused. */
  function browserScroll(delta: number) {
    rawScrollTop = scrollTop() + delta
    scrollTop()
    scrollPending = false
    scroller()?.dispatchEvent(new Event('scroll'))
  }

  function rowTop(key: string) {
    let offset = 0
    for (const element of rowElements()) {
      if (element.getAttribute(ROW_KEY_ATTRIBUTE) === key) return offset - scrollTop()
      offset += rowHeight(element)
    }
    return null
  }

  return {
    setHeight: (key: string, height: number) => heights.set(key, height),
    /** The scroller's height, which the chat around it can change; a taller one clamps. */
    setClientHeight: (height: number) => {
      clientHeight = height
      scrollTop()
    },
    /** Focus moving to `target`, and the browser's scroll by `delta` to show it. */
    focusScroll: (target: Element, delta: number) => {
      target.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      browserScroll(delta)
    },
    rowTop,
    mode: () => scroller()?.getAttribute('data-transcript-mode'),
    distanceToBottom: () => maxScrollTop() - scrollTop(),
    get scrollTop() {
      return scrollTop()
    },
    /** Delivers the scroll event a browser fires after a write or a clamp. */
    flushScroll: () => {
      scrollTop()
      if (!scrollPending) return
      scrollPending = false
      scroller()?.dispatchEvent(new Event('scroll'))
    },
    /** A reader scrolling by this delta, with the wheel intent a browser reports first. */
    userScroll: (delta: number) => {
      scroller()?.dispatchEvent(new WheelEvent('wheel', { deltaY: delta, bubbles: true }))
      browserScroll(delta)
    },
    /** What is left of the smooth scroll the page asked for, in pixels. */
    get glideLeft() {
      return glideLeft
    },
    /** One step of that smooth scroll, as a browser reports it once a frame. */
    glideBy: (delta: number) => {
      glideLeft -= delta
      browserScroll(delta)
    },
    /**
     * A wheel as Chromium delivers it: the view has moved by the time the wheel is reported, and
     * the scroll event follows.
     */
    wheelScroll: (delta: number) => {
      rawScrollTop = scrollTop() + delta
      scrollTop()
      scroller()?.dispatchEvent(new WheelEvent('wheel', { deltaY: delta, bubbles: true }))
      scrollPending = false
      scroller()?.dispatchEvent(new Event('scroll'))
    },
    /** The rest of that smooth scroll, and the browser's report that it ended. */
    finishGlide: () => {
      browserScroll(glideLeft)
      glideLeft = 0
      scroller()?.dispatchEvent(new Event('scrollend'))
    },
    restore: () => {
      boundingRect.mockRestore()
      for (const [property, descriptor] of originals) {
        if (descriptor) Object.defineProperty(HTMLElement.prototype, property, descriptor)
        else Reflect.deleteProperty(HTMLElement.prototype, property)
      }
    },
  }
}

export function userMessage(id: string) {
  const message: UIMessage = { id, role: 'user', parts: [{ type: 'text', content: id }] }
  return message
}

export function assistantMessage(id: string, withToolCall: boolean) {
  const message: UIMessage = {
    id,
    role: 'assistant',
    parts: [
      { type: 'text', content: 'Looking' },
      ...(withToolCall
        ? [
            {
              type: 'tool-call' as const,
              id: `${id}-tool`,
              name: 'read',
              arguments: '{}',
              state: 'input-available',
            },
          ]
        : []),
    ],
  }
  return message
}

export function messageRow(message: UIMessage) {
  const row: MessageChatRow = {
    type: 'message',
    message,
    isStreaming: false,
    isRunActive: true,
    showTurnDivider: false,
  }
  return row
}

export function turnFoldRow(turnKey: string) {
  const row: ChatRow = {
    type: 'turn-fold',
    id: `turn-fold:${turnKey}`,
    turnKey,
    label: 'Worked',
    durationMs: null,
    interrupted: false,
  }
  return row
}

export function transcriptSection(
  messages: readonly UIMessage[],
  overrides: Partial<ChatTranscriptSectionState> = {},
) {
  const lastUser = [...messages].reverse().find((message) => message.role === 'user')
  const state: ChatTranscriptSectionState = {
    messages: [...messages],
    isLoading: true,
    projectPath: '/repo',
    worktreePath: null,
    workingPath: null,
    recentProjects: [],
    activeSessionId: null,
    // A known branch: a new Session's view keeps its send pending until its branch is known.
    activeBranchId: SessionBranchId('main'),
    turnsByAnchorNodeId: new Map(),
    onToggleTurnFold: () => {},
    onDismissInterruptedRun: () => {},
    chatRows: messages.map(messageRow),
    extensionRegistry: null,
    extensionProjectPaths: [],
    lastUserMessageId: lastUser?.id ?? null,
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

/** `count` turns: prompts `u1`… each answered by `a1`…, every row 100px tall. */
export function turns(count: number) {
  return Array.from({ length: count }, (_, index) => [
    userMessage(`u${String(index + 1)}`),
    assistantMessage(`a${String(index + 1)}`, false),
  ]).flat()
}

let sessions = 0

/** A Session of its own for each transcript: reading positions outlive a test, keyed by Session. */
export function ownSessionSection(
  messages: readonly UIMessage[],
  overrides: Partial<ChatTranscriptSectionState> = {},
) {
  sessions += 1
  return transcriptSection(messages, {
    isLoading: false,
    activeSessionId: SessionId(`own-session-${String(sessions)}`),
    ...overrides,
  })
}
