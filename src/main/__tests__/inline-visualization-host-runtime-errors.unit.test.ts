import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuntimeElement, runtimeHarness } from './inline-visualization-host-runtime.test-harness'

const FRAME_ERROR = 'openwaggle:inline-visualization:frame-error'
const ERROR_REPEATS = 'openwaggle:inline-visualization:error-repeats'
const RESIZE = 'openwaggle:inline-visualization:resize'

function messagesOfType(messages: readonly unknown[], type: string) {
  return messages.filter(
    (message) =>
      typeof message === 'object' && message !== null && Reflect.get(message, 'type') === type,
  )
}

describe('inline visualization host runtime error reporting', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reports an uncaught error and never an ending message', () => {
    const { dispatchWindowEvent, postedMessages } = runtimeHarness()

    dispatchWindowEvent('error', {
      message: 'Uncaught TypeError: x is not a function',
      lineno: 12,
      colno: 5,
      error: new TypeError('x is not a function'),
    })

    expect(messagesOfType(postedMessages, FRAME_ERROR)).toEqual([
      expect.objectContaining({
        kind: 'script-error',
        phase: 'load',
        errorType: 'TypeError',
        message: 'Uncaught TypeError: x is not a function',
        line: 12,
        column: 5,
      }),
    ])
    expect(messagesOfType(postedMessages, 'openwaggle:inline-visualization:error')).toEqual([])
  })

  it('reports an unhandled rejection with its reason', () => {
    const { dispatchWindowEvent, postedMessages } = runtimeHarness()

    dispatchWindowEvent('unhandledrejection', { reason: new RangeError('too far') })
    dispatchWindowEvent('unhandledrejection', { reason: 'plain text reason' })

    expect(messagesOfType(postedMessages, FRAME_ERROR)).toEqual([
      expect.objectContaining({
        kind: 'unhandled-rejection',
        errorType: 'RangeError',
        message: 'too far',
      }),
      expect.objectContaining({
        kind: 'unhandled-rejection',
        errorType: 'unknown',
        message: 'plain text reason',
      }),
    ])
  })

  it.each([
    'ResizeObserver loop completed with undelivered notifications.',
    'ResizeObserver loop limit exceeded',
  ])('ignores Chromium\'s harmless "%s" warning', (message) => {
    const { dispatchWindowEvent, postedMessages } = runtimeHarness()

    dispatchWindowEvent('error', { message })

    expect(messagesOfType(postedMessages, FRAME_ERROR)).toEqual([])
    expect(messagesOfType(postedMessages, ERROR_REPEATS)).toEqual([])
  })

  it('reports a script, style or image that fails to load, with its URL', () => {
    const { dispatchWindowEvent, postedMessages } = runtimeHarness()

    dispatchWindowEvent('error', {
      target: new RuntimeElement('script', { src: 'https://cdn.example/chart.js' }),
    })
    dispatchWindowEvent('error', {
      target: new RuntimeElement('link', { href: 'https://cdn.example/a.css' }),
    })
    dispatchWindowEvent('error', {
      target: new RuntimeElement('img', { src: 'https://cdn.example/a.png' }),
    })
    dispatchWindowEvent('error', { target: new RuntimeElement('video', { src: 'x' }) })

    expect(messagesOfType(postedMessages, FRAME_ERROR)).toEqual([
      expect.objectContaining({ kind: 'load-failed', url: 'https://cdn.example/chart.js' }),
      expect.objectContaining({ kind: 'load-failed', url: 'https://cdn.example/a.css' }),
      expect.objectContaining({ kind: 'load-failed', url: 'https://cdn.example/a.png' }),
    ])
  })

  it('reports a request the content security policy refuses, with the blocked URL', () => {
    const { dispatchWindowEvent, postedMessages } = runtimeHarness()

    dispatchWindowEvent('securitypolicyviolation', {
      blockedURI: 'http://192.168.1.2/api',
      effectiveDirective: 'connect-src',
    })
    dispatchWindowEvent('securitypolicyviolation', {
      blockedURI: 'eval',
      effectiveDirective: 'script-src',
    })

    const [network, evaluated] = messagesOfType(postedMessages, FRAME_ERROR)
    expect(network).toMatchObject({ kind: 'request-refused', url: 'http://192.168.1.2/api' })
    expect(evaluated).toMatchObject({ kind: 'request-refused' })
    expect(evaluated).not.toHaveProperty('url')
  })

  it('trims messages to 300 characters', () => {
    const { dispatchWindowEvent, postedMessages } = runtimeHarness()

    dispatchWindowEvent('error', { message: 'x'.repeat(900) })

    const [reported] = messagesOfType(postedMessages, FRAME_ERROR)
    expect(Reflect.get(reported ?? {}, 'message')).toHaveLength(300)
  })

  it('marks an error as happening during interaction once trusted input has happened', () => {
    const { dispatchWindowEvent, postedMessages } = runtimeHarness()

    dispatchWindowEvent('error', { message: 'while loading' })
    dispatchWindowEvent('click', { isTrusted: false })
    dispatchWindowEvent('error', { message: 'after a synthetic click' })
    dispatchWindowEvent('pointerdown', { isTrusted: true })
    dispatchWindowEvent('error', { message: 'after a real click' })

    expect(
      messagesOfType(postedMessages, FRAME_ERROR).map((message) =>
        Reflect.get(message ?? {}, 'phase'),
      ),
    ).toEqual(['load', 'load', 'interaction'])
  })

  it('posts each distinct error once, counts repeats, and caps distinct errors at 20', () => {
    vi.useFakeTimers()
    const { dispatchWindowEvent, postedMessages } = runtimeHarness()

    for (let round = 0; round < 50; round += 1) {
      dispatchWindowEvent('error', { message: 'same error again' })
    }
    for (let index = 0; index < 40; index += 1) {
      dispatchWindowEvent('error', { message: `distinct ${String(index)}` })
    }

    // 1 repeated error + 19 more distinct ones fill the cap.
    expect(messagesOfType(postedMessages, FRAME_ERROR)).toHaveLength(20)
    expect(messagesOfType(postedMessages, ERROR_REPEATS)).toEqual([])
    vi.advanceTimersByTime(1_000)
    expect(messagesOfType(postedMessages, ERROR_REPEATS)).toEqual([
      expect.objectContaining({ count: 49 + 21 }),
    ])
  })

  it('does not throw into the page when reading an error fails', () => {
    const { dispatchWindowEvent, postedMessages } = runtimeHarness()
    const hostile = {
      get name() {
        throw new Error('patched getter')
      },
    }

    expect(() => {
      dispatchWindowEvent('error', { message: 'boom', error: hostile })
    }).not.toThrow()
    expect(messagesOfType(postedMessages, FRAME_ERROR)).toEqual([])
  })
})

describe('inline visualization host runtime size reporting', () => {
  it('reports the size only when the height changed', () => {
    const {
      dispatchMutations,
      dispatchResize,
      dispatchWindowEvent,
      flushAnimationFrames,
      postedMessages,
      setContentHeight,
    } = runtimeHarness()

    dispatchWindowEvent('DOMContentLoaded')
    setContentHeight(400)
    dispatchMutations()
    flushAnimationFrames()
    dispatchResize()
    dispatchMutations()
    flushAnimationFrames()
    expect(
      messagesOfType(postedMessages, RESIZE).map((message) => Reflect.get(message ?? {}, 'height')),
    ).toEqual([0, 400])
    setContentHeight(450)
    dispatchResize()
    flushAnimationFrames()
    dispatchResize()
    flushAnimationFrames()

    expect(
      messagesOfType(postedMessages, RESIZE).map((message) => Reflect.get(message ?? {}, 'height')),
    ).toEqual([0, 400, 450])
  })
})
