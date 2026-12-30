import { SessionId } from '@shared/types/brand'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const FRAME_DEADLINE_MS = 10_000
const FRAME_HEARTBEAT_INTERVAL_MS = 5_000
const CAPABILITY = 'test-capability-1234567890'
const apiMock = vi.hoisted(() => ({
  registerInlineVisualizationFrame: vi.fn(),
  unregisterInlineVisualizationFrame: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

import {
  type InlineVisualizationDiagnosticsEvent,
  subscribeInlineVisualizationDiagnostics,
} from '../../state/inline-visualization-diagnostics'
import { clearInlineVisualizationStatesForTests } from '../../state/inline-visualization-state'
import { InlineVisualization } from '../InlineVisualization'
import { visualizationFrameWindow } from './inline-visualization-test-helpers'

function currentVisualizationFrame(title: string) {
  const element = screen.getByTitle(title)
  if (!(element instanceof HTMLIFrameElement)) {
    throw new Error(`Expected ${title} to be an iframe.`)
  }
  return element
}

function dispatchProtocol(frame: HTMLIFrameElement, type: string, capability = CAPABILITY) {
  const url = new URL(frame.src)
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      origin: `${url.protocol}//${url.host}`,
      data: { type, capability },
    }),
  )
}

function dispatchBootstrap(frame: HTMLIFrameElement, capability = CAPABILITY) {
  dispatchProtocol(frame, 'openwaggle:inline-visualization:bootstrap', capability)
}

function dispatchPong(frame: HTMLIFrameElement) {
  dispatchProtocol(frame, 'openwaggle:inline-visualization:pong')
}
function dispatchReady(frame: HTMLIFrameElement) {
  dispatchBootstrap(frame)
  dispatchProtocol(frame, 'openwaggle:inline-visualization:ready')
}

function dispatchResize(frame: HTMLIFrameElement, height: number) {
  const url = new URL(frame.src)
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      origin: `${url.protocol}//${url.host}`,
      data: {
        type: 'openwaggle:inline-visualization:resize',
        capability: CAPABILITY,
        height,
      },
    }),
  )
}

function dispatchUnauthenticatedMessage(frame: HTMLIFrameElement) {
  const url = new URL(frame.src)
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      origin: `${url.protocol}//${url.host}`,
      data: { type: 'fragment-controlled-flood' },
    }),
  )
}

async function renderFrame(path: string, title: string) {
  render(
    <InlineVisualization
      sessionId={SessionId('session-visualization-1')}
      interactionSessionId={SessionId('session-visualization-1')}
      reference={{ path, title }}
    />,
  )
  await act(async () => undefined)
  return currentVisualizationFrame(title)
}

describe('InlineVisualization health checks', () => {
  beforeEach(() => {
    apiMock.registerInlineVisualizationFrame.mockImplementation(
      async (input: { readonly frameId: string }) => ({
        frameUrl: `openwaggle-visualization://frame-${input.frameId}/document`,
        registrationId: `registration-${input.frameId}`,
      }),
    )
    apiMock.unregisterInlineVisualizationFrame.mockResolvedValue(undefined)
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    clearInlineVisualizationStatesForTests()
    for (const mock of Object.values(apiMock)) mock.mockReset()
  })

  it('keeps a frame mounted with a quiet Not responding bar when it never starts after ten seconds', async () => {
    const events: InlineVisualizationDiagnosticsEvent[] = []
    const unsubscribe = subscribeInlineVisualizationDiagnostics((event) => events.push(event))
    try {
      const frame = await renderFrame('/repo/unresponsive-map.html', 'Unresponsive map')
      act(() => {
        vi.advanceTimersByTime(FRAME_DEADLINE_MS - 1)
      })
      expect(screen.queryByRole('status')).toBeNull()
      expect(screen.queryByRole('alert')).toBeNull()

      act(() => {
        vi.advanceTimersByTime(1)
      })

      expect(screen.getByTitle('Unresponsive map')).toBe(frame)
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByRole('status')).toHaveTextContent('Not responding')
      expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Start fresh' })).toBeNull()
      expect(apiMock.unregisterInlineVisualizationFrame).not.toHaveBeenCalled()
    } finally {
      unsubscribe()
    }

    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'ended', reason: 'unresponsive' }),
    )
  })

  it('gives a page ten more seconds from its bootstrap message to finish parsing', async () => {
    const frame = await renderFrame('/repo/slow-parse.html', 'Slow parse')
    act(() => {
      vi.advanceTimersByTime(FRAME_DEADLINE_MS - 1_000)
      dispatchBootstrap(frame)
      vi.advanceTimersByTime(FRAME_DEADLINE_MS - 1)
    })
    expect(screen.queryByRole('status')).toBeNull()

    act(() => {
      vi.advanceTimersByTime(1)
    })

    expect(screen.getByTitle('Slow parse')).toBe(frame)
    expect(screen.getByRole('status')).toHaveTextContent('Not responding')
  })

  it('stops the load deadline when the page is ready', async () => {
    const frame = await renderFrame('/repo/ready-map.html', 'Ready map')
    act(() => {
      dispatchReady(frame)
      vi.advanceTimersByTime(FRAME_HEARTBEAT_INTERVAL_MS - 1)
    })

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByTitle('Ready map')).toBeInTheDocument()
  })

  it('keeps a hung frame mounted with Reload and Start fresh when a saved state exists', async () => {
    const frame = await renderFrame('/repo/silent-map.html', 'Silent map')
    const postMessage = vi.spyOn(visualizationFrameWindow(frame), 'postMessage')
    act(() => {
      dispatchReady(frame)
      const url = new URL(frame.src)
      window.dispatchEvent(
        new MessageEvent('message', {
          source: frame.contentWindow,
          origin: `${url.protocol}//${url.host}`,
          data: {
            type: 'openwaggle:inline-visualization:state',
            capability: CAPABILITY,
            state: { tab: 'details' },
          },
        }),
      )
      // The first ping goes out at five seconds; its answer is due ten seconds later.
      vi.advanceTimersByTime(FRAME_HEARTBEAT_INTERVAL_MS + FRAME_DEADLINE_MS - 1)
    })
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'openwaggle:inline-visualization:health-check' },
      expect.any(String),
    )
    expect(screen.queryByRole('status')).toBeNull()

    act(() => {
      vi.advanceTimersByTime(1)
    })

    expect(screen.getByTitle('Silent map')).toBe(frame)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Not responding')
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start fresh' })).toBeInTheDocument()

    // Reload unmounts the hung iframe and mounts a fresh frame with the last reported state
    // (reusing the same iframe would be blocked by Electron's cross-origin frame navigation guard).
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    await act(async () => undefined)
    expect(apiMock.registerInlineVisualizationFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ restoredState: { tab: 'details' } }),
    )
    expect(currentVisualizationFrame('Silent map')).not.toBe(frame)
    expect(screen.queryByRole('status')).toBeNull()

    // Hang again and choose Start fresh to drop the saved state.
    act(() => {
      vi.advanceTimersByTime(FRAME_DEADLINE_MS)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Start fresh' }))
    await act(async () => undefined)
    expect(apiMock.registerInlineVisualizationFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ restoredState: null }),
    )
  })

  it('keeps a frame that answers every heartbeat', async () => {
    const frame = await renderFrame('/repo/answering-map.html', 'Answering map')
    act(() => {
      dispatchReady(frame)
    })
    for (let beat = 0; beat < 6; beat += 1) {
      act(() => {
        vi.advanceTimersByTime(FRAME_HEARTBEAT_INTERVAL_MS)
        dispatchPong(frame)
      })
    }

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTitle('Answering map')).toBeInTheDocument()
  })

  it('does not end a frame for flooding messages: there is no message-rate limit', async () => {
    const frame = await renderFrame('/repo/busy-map.html', 'Busy map')
    act(() => {
      dispatchReady(frame)
      for (let index = 0; index < 400; index += 1) {
        dispatchResize(frame, 320 + index)
        dispatchUnauthenticatedMessage(frame)
      }
    })

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTitle('Busy map')).toBeInTheDocument()
  })

  it('ends a frame that loads another page after its runtime started', async () => {
    const frame = await renderFrame('/repo/navigating-map.html', 'Navigating map')
    act(() => {
      dispatchReady(frame)
      fireEvent.load(frame)
    })
    expect(screen.queryByRole('alert')).toBeNull()

    act(() => {
      fireEvent.load(frame)
    })

    expect(screen.getByRole('alert')).toHaveTextContent('navigated away')
    expect(screen.queryByTitle('Navigating map')).toBeNull()
  })

  it('ends a frame whose document is replaced by one with a new capability', async () => {
    const frame = await renderFrame('/repo/reloading-map.html', 'Reloading map')
    act(() => {
      dispatchReady(frame)
      dispatchBootstrap(frame, 'another-capability-1234567890')
    })

    expect(screen.getByRole('alert')).toHaveTextContent('navigated away')
  })
})
