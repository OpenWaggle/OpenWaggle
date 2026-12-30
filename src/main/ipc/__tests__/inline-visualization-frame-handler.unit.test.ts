import { EventEmitter } from 'node:events'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  typedHandleMock,
  reportErrorMock,
  recordOutcomeMock,
  registerFrameMock,
  unregisterFrameMock,
  openInBrowserMock,
  closeInBrowserMock,
} = vi.hoisted(() => ({
  typedHandleMock: vi.fn(),
  reportErrorMock: vi.fn(),
  recordOutcomeMock: vi.fn(),
  registerFrameMock: vi.fn(),
  unregisterFrameMock: vi.fn(),
  openInBrowserMock: vi.fn(),
  closeInBrowserMock: vi.fn(),
}))

vi.mock('electron', () => ({ protocol: { handle: vi.fn() } }))
vi.mock('../typed-ipc', () => ({ typedHandle: typedHandleMock }))
vi.mock('../../desktop-ui', () => ({
  browserWindowFromWebContents: vi.fn(),
  showSaveDialog: vi.fn(),
}))
vi.mock('../../error-reporting', () => ({ reportError: reportErrorMock }))
vi.mock('../../inline-visualization-outcome', () => ({
  recordInlineVisualizationOutcome: recordOutcomeMock,
}))
vi.mock('../../inline-visualization-open-in-browser', () => ({
  openInlineVisualizationInBrowser: openInBrowserMock,
  closeStandaloneVisualizationBrowserServer: closeInBrowserMock,
}))
vi.mock('../../inline-visualization-protocol', () => ({
  RESTORED_STATE_REFUSAL: 'Invalid visualization restored state',
  registerInlineVisualizationFrame: registerFrameMock,
  unregisterInlineVisualizationFrame: unregisterFrameMock,
  unregisterInlineVisualizationFramesForOwner: vi.fn(),
}))

import { registerInlineVisualizationFrameHandlers } from '../inline-visualization-frame-handler'

type Handler = (event: unknown, input: unknown) => Effect.Effect<unknown, unknown>

function handler(channel: string) {
  const call = typedHandleMock.mock.calls.find(([name]) => name === channel)
  const registered: unknown = call?.[1]
  if (typeof registered !== 'function') throw new Error(`No handler for ${channel}`)
  return ((event, input) => registered(event, input)) satisfies Handler
}

const sender = Object.assign(new EventEmitter(), { id: 7 })
const REGISTRATION = {
  frameId: '12345678-1234-4123-8123-123456789abc',
  reducedMotion: false,
  sessionId: 'session-1',
  sourcePath: '/visualizations/a.html',
}

describe('inline visualization frame handlers (ADR 0111)', () => {
  beforeEach(() => {
    typedHandleMock.mockReset()
    reportErrorMock.mockReset()
    recordOutcomeMock.mockReset()
    registerFrameMock.mockReset()
    unregisterFrameMock.mockReset()
    openInBrowserMock.mockReset()
    openInBrowserMock.mockResolvedValue(true)
    closeInBrowserMock.mockReset()
    closeInBrowserMock.mockResolvedValue(undefined)
    registerInlineVisualizationFrameHandlers()
  })

  it('records an outcome sent on the unregister channel and releases nothing', async () => {
    const outcome = {
      sessionId: 'session-1',
      sourcePath: '/visualizations/a.html',
      ready: true,
      errors: [
        {
          kind: 'script-error',
          phase: 'load',
          errorType: 'TypeError',
          message: 'x is not a function',
        },
      ],
    }

    await Effect.runPromise(handler('visualizations:unregister-frame')({ sender }, { outcome }))

    expect(recordOutcomeMock).toHaveBeenCalledWith(outcome)
    expect(unregisterFrameMock).not.toHaveBeenCalled()
  })

  it('still releases a registration', async () => {
    const release = { frameId: REGISTRATION.frameId, registrationId: 'registration-1' }

    await Effect.runPromise(handler('visualizations:unregister-frame')({ sender }, release))

    expect(unregisterFrameMock).toHaveBeenCalledWith(release, 7)
    expect(recordOutcomeMock).not.toHaveBeenCalled()
  })

  it.each([
    [
      'an outcome with more than 32 errors',
      {
        outcome: {
          sessionId: 's',
          sourcePath: '/a.html',
          ready: true,
          errors: Array.from({ length: 33 }, () => ({
            kind: 'script-error',
            phase: 'load',
            errorType: 'Error',
            message: 'x',
          })),
        },
      },
    ],
    [
      'an outcome with an end reason that does not exist',
      {
        outcome: {
          sessionId: 's',
          sourcePath: '/a.html',
          ready: true,
          errors: [],
          endReason: 'because',
        },
      },
    ],
    [
      'an outcome with an oversized message',
      {
        outcome: {
          sessionId: 's',
          sourcePath: '/a.html',
          ready: true,
          errors: [
            { kind: 'script-error', phase: 'load', errorType: 'Error', message: 'x'.repeat(5000) },
          ],
        },
      },
    ],
    ['neither a registration nor an outcome', { something: 'else' }],
  ])('refuses %s', async (_label, input) => {
    await expect(
      Effect.runPromise(handler('visualizations:unregister-frame')({ sender }, input)),
    ).rejects.toBeDefined()
    expect(recordOutcomeMock).not.toHaveBeenCalled()
  })

  it('names the outcome field that failed, not the release field an outcome does not have', async () => {
    const outcome = { sessionId: 's', sourcePath: '/a.html', ready: true, errors: [], model: 5 }

    await expect(
      Effect.runPromise(handler('visualizations:unregister-frame')({ sender }, { outcome })),
    ).rejects.toThrow(/outcome\.model/u)
    await expect(
      Effect.runPromise(handler('visualizations:unregister-frame')({ sender }, { outcome })),
    ).rejects.not.toThrow(/frameId/u)
  })

  it('reports a malformed registration to Sentry with a fixed message', async () => {
    await expect(
      Effect.runPromise(
        handler('visualizations:register-frame')({ sender }, { frameId: 5, secret: '/Users/me' }),
      ),
    ).rejects.toBeDefined()

    expect(reportErrorMock).toHaveBeenCalledTimes(1)
    const [error, origin] = reportErrorMock.mock.calls[0] ?? []
    expect(error).toMatchObject({ message: 'Inline visualization frame registration failed' })
    expect(origin).toBe('application')
  })

  it('reports a registration its own code refused, but not a state the page made too large', async () => {
    registerFrameMock.mockImplementationOnce(() => {
      throw new Error('Visualization frame id is already registered')
    })
    await expect(
      Effect.runPromise(handler('visualizations:register-frame')({ sender }, REGISTRATION)),
    ).rejects.toBeDefined()
    expect(reportErrorMock).toHaveBeenCalledTimes(1)

    registerFrameMock.mockImplementationOnce(() => {
      throw new Error('Invalid visualization restored state')
    })
    await expect(
      Effect.runPromise(handler('visualizations:register-frame')({ sender }, REGISTRATION)),
    ).rejects.toBeDefined()
    expect(reportErrorMock).toHaveBeenCalledTimes(1)
  })

  it('routes explicit Open in browser requests on the download channel and validates input', async () => {
    const request = {
      sessionId: 'session-1',
      sourcePath: '/visualizations/a.html',
      title: 'Latency chart',
      theme: 'dark' as const,
    }

    const result = await Effect.runPromise(
      handler('visualizations:save-download')({ sender }, { openInBrowser: request }),
    )

    expect(result).toBe(true)
    expect(openInBrowserMock).toHaveBeenCalledWith(request)

    await expect(
      Effect.runPromise(
        handler('visualizations:save-download')(
          { sender },
          { openInBrowser: { ...request, theme: 'sepia' } },
        ),
      ),
    ).rejects.toThrow(/openInBrowser\.theme/u)
  })

  it('closes the loopback server when the last owner of an Open in browser request is destroyed', async () => {
    // A fresh module with no monitored owners, so only the Open in browser path can attach the
    // `destroyed` listener this test depends on.
    vi.resetModules()
    typedHandleMock.mockReset()
    const { registerInlineVisualizationFrameHandlers: registerFresh } =
      await import('../inline-visualization-frame-handler')
    registerFresh()
    const openOnlySender = Object.assign(new EventEmitter(), { id: 8 })
    await Effect.runPromise(
      handler('visualizations:save-download')(
        { sender: openOnlySender },
        {
          openInBrowser: {
            sessionId: 'session-1',
            sourcePath: '/visualizations/a.html',
            title: 'Latency chart',
            theme: 'dark',
          },
        },
      ),
    )
    expect(closeInBrowserMock).not.toHaveBeenCalled()

    openOnlySender.emit('destroyed')
    await vi.waitFor(() => {
      expect(closeInBrowserMock).toHaveBeenCalledTimes(1)
    })
  })
})
