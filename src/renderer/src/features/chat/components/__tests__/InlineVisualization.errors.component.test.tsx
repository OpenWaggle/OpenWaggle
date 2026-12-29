import { SessionId } from '@shared/types/brand'
import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type InlineVisualizationDiagnosticsEvent,
  subscribeInlineVisualizationDiagnostics,
} from '../../state/inline-visualization-diagnostics'
import {
  clearInlineVisualizationStatesForTests,
  retainedInlineVisualizationState,
} from '../../state/inline-visualization-state'
import { clearPinnedInlineVisualizationFramesForTests } from '../inline-visualization-frame-retention'
import { dispatchFrameMessage, visualizationFrame } from './inline-visualization-test-helpers'

const apiMock = vi.hoisted(() => ({
  registerInlineVisualizationFrame: vi.fn(),
  unregisterInlineVisualizationFrame: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

import { InlineVisualization } from '../InlineVisualization'

const SESSION_ID = SessionId('session-visualization-errors')
const PATH = '/repo/errors-map.html'
const TITLE = 'Errors map'
const PREFIX = 'openwaggle:inline-visualization:'

function frameError(overrides: Partial<InlineVisualizationFrameError> = {}) {
  return {
    type: `${PREFIX}frame-error`,
    kind: 'script-error',
    phase: 'load',
    errorType: 'TypeError',
    message: 'x is not a function',
    ...overrides,
  }
}

function renderVisualization() {
  return render(
    <InlineVisualization
      sessionId={SESSION_ID}
      interactionSessionId={SESSION_ID}
      reference={{ path: PATH, title: TITLE }}
    />,
  )
}

async function startFrame() {
  const frame = await visualizationFrame(TITLE)
  act(() => {
    dispatchFrameMessage(frame, { type: `${PREFIX}bootstrap` })
    dispatchFrameMessage(frame, { type: `${PREFIX}ready` })
  })
  return frame
}

describe('InlineVisualization errors', () => {
  beforeEach(() => {
    apiMock.registerInlineVisualizationFrame.mockImplementation(
      async (input: { readonly frameId: string }) => ({
        frameUrl: `openwaggle-visualization://frame-${input.frameId}/document`,
        registrationId: `registration-${input.frameId}`,
      }),
    )
    apiMock.unregisterInlineVisualizationFrame.mockResolvedValue(undefined)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    clearInlineVisualizationStatesForTests()
    clearPinnedInlineVisualizationFramesForTests()
    for (const mock of Object.values(apiMock)) mock.mockReset()
  })

  it('keeps a visualization on screen when its script throws, and shows an error badge', async () => {
    renderVisualization()
    const frame = await startFrame()

    act(() => {
      dispatchFrameMessage(frame, frameError())
      dispatchFrameMessage(frame, frameError({ message: 'second failure', phase: 'interaction' }))
    })

    expect(screen.getByTitle(TITLE)).toBe(frame)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(apiMock.unregisterInlineVisualizationFrame).not.toHaveBeenCalled()
    const badge = screen.getByRole('button', { name: /2 errors/u })
    expect(badge).toHaveTextContent('2 errors')
    expect(badge).toHaveTextContent('second failure')
    expect(screen.queryByRole('button', { name: /fix with agent/iu })).toBeNull()
  })

  it('lists the messages when the badge is clicked', async () => {
    renderVisualization()
    const frame = await startFrame()
    act(() => {
      dispatchFrameMessage(
        frame,
        frameError({
          kind: 'load-failed',
          message: 'Failed to load script',
          url: 'https://cdn.example/a.js',
        }),
      )
      dispatchFrameMessage(frame, frameError({ line: 7, column: 3 }))
    })
    expect(screen.queryByRole('list', { name: 'Visualization errors' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /2 errors/u }))

    const list = screen.getByRole('list', { name: 'Visualization errors' })
    expect(list).toHaveTextContent('Failed to load script')
    expect(list).toHaveTextContent('https://cdn.example/a.js')
    expect(list).toHaveTextContent('x is not a function')
    expect(list).toHaveTextContent('line 7:3')
  })

  it('counts repeats the runtime did not post', async () => {
    renderVisualization()
    const frame = await startFrame()

    act(() => {
      dispatchFrameMessage(frame, frameError())
      dispatchFrameMessage(frame, { type: `${PREFIX}error-repeats`, count: 41 })
    })

    expect(screen.getByRole('button', { name: /42 errors/u })).toBeInTheDocument()
  })

  it('shows no badge for a visualization that reported no errors', async () => {
    renderVisualization()
    await startFrame()

    expect(screen.queryByRole('button', { name: /error/u })).toBeNull()
  })

  it('holds the frame height of a page that keeps chasing its own height', async () => {
    vi.useFakeTimers()
    renderVisualization()
    await act(async () => undefined)
    const frame = screen.getByTitle(TITLE)
    if (!(frame instanceof HTMLIFrameElement)) throw new Error('Expected an iframe')
    act(() => {
      dispatchFrameMessage(frame, { type: `${PREFIX}bootstrap` })
      dispatchFrameMessage(frame, { type: `${PREFIX}ready` })
      for (let step = 1; step <= 60; step += 1) {
        dispatchFrameMessage(frame, { type: `${PREFIX}resize`, height: 320 + step * 100 })
      }
    })

    const heldHeight = Number.parseInt(frame.style.height, 10)
    expect(heldHeight).toBeLessThan(320 + 60 * 100)
    expect(screen.getByTitle(TITLE)).toBe(frame)

    act(() => {
      vi.advanceTimersByTime(1_000)
    })

    expect(frame).toHaveStyle({ height: `${String(320 + 60 * 100)}px` })
  })

  it('reports what happened to the diagnostics contract', async () => {
    const events: InlineVisualizationDiagnosticsEvent[] = []
    const unsubscribe = subscribeInlineVisualizationDiagnostics((event) => events.push(event))
    try {
      const view = renderVisualization()
      const frame = await startFrame()
      act(() => {
        dispatchFrameMessage(
          frame,
          frameError({ kind: 'request-refused', url: 'http://10.0.0.1/' }),
        )
        dispatchFrameMessage(frame, { type: `${PREFIX}bootstrap` }, 'another-capability-1234567890')
      })
      view.unmount()
    } finally {
      unsubscribe()
    }

    const kinds = events.map((event) => event.kind)
    expect(kinds).toEqual(['mounted', 'ready', 'error', 'ended', 'unmounted'])
    const [mounted, , error, ended] = events
    expect(mounted).toMatchObject({ sessionId: SESSION_ID, sourcePath: PATH })
    expect(error).toMatchObject({
      error: { kind: 'request-refused', phase: 'load', url: 'http://10.0.0.1/' },
    })
    expect(ended).toMatchObject({ reason: 'navigated' })
    expect(new Set(events.map((event) => event.instanceId)).size).toBe(1)
  })

  it('reports a source the host could not read', async () => {
    const events: InlineVisualizationDiagnosticsEvent[] = []
    const unsubscribe = subscribeInlineVisualizationDiagnostics((event) => events.push(event))
    try {
      renderVisualization()
      const frame = await visualizationFrame(TITLE)
      act(() => {
        dispatchFrameMessage(frame, { type: `${PREFIX}bootstrap` })
        dispatchFrameMessage(frame, { type: `${PREFIX}error`, reason: 'missing' })
      })
    } finally {
      unsubscribe()
    }

    expect(events.map((event) => event.kind)).toContain('source-unavailable')
    expect(events.find((event) => event.kind === 'source-unavailable')).toMatchObject({
      reason: 'missing',
    })
    expect(screen.getByRole('alert')).toHaveTextContent('source file could not be found')
  })

  it('restores the last reported state on Retry, and starts fresh on request', async () => {
    renderVisualization()
    const frame = await startFrame()
    act(() => {
      dispatchFrameMessage(frame, { type: `${PREFIX}state`, state: { tab: 'costs' } })
      dispatchFrameMessage(frame, { type: `${PREFIX}bootstrap` }, 'another-capability-1234567890')
    })
    expect(screen.getByRole('alert')).toHaveTextContent('navigated away')
    expect(retainedInlineVisualizationState(SESSION_ID, PATH)).toEqual({ tab: 'costs' })

    fireEvent.click(screen.getByRole('button', { name: 'Retry visualization' }))
    await screen.findByTitle(TITLE)
    expect(apiMock.registerInlineVisualizationFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ restoredState: { tab: 'costs' } }),
    )

    const retried = await visualizationFrame(TITLE)
    act(() => {
      dispatchFrameMessage(retried, { type: `${PREFIX}bootstrap` })
      dispatchFrameMessage(retried, { type: `${PREFIX}bootstrap` }, 'a-third-capability-1234567890')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Start fresh' }))
    await screen.findByTitle(TITLE)

    expect(apiMock.registerInlineVisualizationFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ restoredState: null }),
    )
  })
})
