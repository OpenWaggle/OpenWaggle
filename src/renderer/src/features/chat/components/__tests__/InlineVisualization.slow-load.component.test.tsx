import { SessionId } from '@shared/types/brand'
import { cleanup, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, expect, it, describe, vi } from 'vitest'

const FRAME_DEADLINE_MS = 10_000
const FRAME_HEARTBEAT_INTERVAL_MS = 5_000
const FRAME_LOAD_CAP_MS = 60_000
const CAPABILITY = 'test-capability-1234567890'
const apiMock = vi.hoisted(() => ({
  registerInlineVisualizationFrame: vi.fn(),
  unregisterInlineVisualizationFrame: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

import { subscribeInlineVisualizationDiagnostics } from '../../state/inline-visualization-diagnostics'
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

function dispatchBootstrap(frame: HTMLIFrameElement) {
  dispatchProtocol(frame, 'openwaggle:inline-visualization:bootstrap')
}

function dispatchPong(frame: HTMLIFrameElement) {
  dispatchProtocol(frame, 'openwaggle:inline-visualization:pong')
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
  for (const mock of Object.values(apiMock)) mock.mockReset()
})

describe('InlineVisualization load liveness: a page whose parser waits on a slow script', () => {
  const heartbeats = (postMessage: { readonly mock: { readonly calls: readonly unknown[][] } }) =>
    postMessage.mock.calls.filter(
      ([message]) =>
        typeof message === 'object' &&
        message !== null &&
        Reflect.get(message, 'type') === 'openwaggle:inline-visualization:health-check',
    ).length

  it('is pinged before it is ready and kept while it answers', async () => {
    const frame = await renderFrame('/repo/slow-cdn.html', 'Slow CDN')
    const postMessage = vi.spyOn(visualizationFrameWindow(frame), 'postMessage')
    act(() => {
      dispatchBootstrap(frame)
    })

    for (let beat = 0; beat < 7; beat += 1) {
      act(() => {
        vi.advanceTimersByTime(FRAME_HEARTBEAT_INTERVAL_MS)
        dispatchPong(frame)
      })
    }

    // 35 seconds after its bootstrap, far past the ten-second deadline.
    expect(heartbeats(postMessage)).toBe(7)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTitle('Slow CDN')).toBeInTheDocument()
  })

  it('is not counted as ready by its answers', async () => {
    const events: string[] = []
    const unsubscribe = subscribeInlineVisualizationDiagnostics((event) => {
      events.push(event.kind)
    })
    const frame = await renderFrame('/repo/slow-cdn-pong.html', 'Slow CDN pong')
    act(() => {
      dispatchBootstrap(frame)
      vi.advanceTimersByTime(FRAME_HEARTBEAT_INTERVAL_MS)
      dispatchPong(frame)
    })

    expect(events).not.toContain('ready')

    act(() => {
      dispatchProtocol(frame, 'openwaggle:inline-visualization:ready')
    })

    expect(events).toContain('ready')
    unsubscribe()
  })

  it('measures unresponsive ten seconds after its last answer while keeping the frame mounted silently', async () => {
    const events: string[] = []
    const unsubscribe = subscribeInlineVisualizationDiagnostics((event) => {
      if (event.kind === 'ended') events.push(event.reason)
    })
    try {
      const frame = await renderFrame('/repo/stalling-cdn.html', 'Stalling CDN')
      act(() => {
        dispatchBootstrap(frame)
        vi.advanceTimersByTime(FRAME_HEARTBEAT_INTERVAL_MS)
        dispatchPong(frame)
        vi.advanceTimersByTime(FRAME_DEADLINE_MS - 1)
      })
      expect(events).toEqual([])

      act(() => {
        vi.advanceTimersByTime(1)
      })

      expect(screen.getByTitle('Stalling CDN')).toBe(frame)
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.queryByRole('status')).toBeNull()
    } finally {
      unsubscribe()
    }
    expect(events).toEqual(['unresponsive'])
  })

  it('measures unresponsive at the overall load cap when it answers but never becomes ready', async () => {
    const events: string[] = []
    const unsubscribe = subscribeInlineVisualizationDiagnostics((event) => {
      if (event.kind === 'ended') events.push(event.reason)
    })
    try {
      const frame = await renderFrame('/repo/never-ready.html', 'Never ready')
      act(() => {
        dispatchBootstrap(frame)
      })
      for (
        let elapsed = 0;
        elapsed < FRAME_LOAD_CAP_MS - FRAME_HEARTBEAT_INTERVAL_MS;
        elapsed += 5_000
      ) {
        act(() => {
          vi.advanceTimersByTime(FRAME_HEARTBEAT_INTERVAL_MS)
          dispatchPong(frame)
        })
      }
      expect(events).toEqual([])

      act(() => {
        vi.advanceTimersByTime(FRAME_HEARTBEAT_INTERVAL_MS)
      })

      expect(screen.getByTitle('Never ready')).toBe(frame)
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.queryByRole('status')).toBeNull()
    } finally {
      unsubscribe()
    }
    expect(events).toEqual(['unresponsive'])
  })

  it('is not ended by the load cap once it is ready', async () => {
    const frame = await renderFrame('/repo/late-ready.html', 'Late ready')
    act(() => {
      dispatchBootstrap(frame)
      vi.advanceTimersByTime(FRAME_HEARTBEAT_INTERVAL_MS)
      dispatchPong(frame)
      dispatchProtocol(frame, 'openwaggle:inline-visualization:ready')
    })
    for (let beat = 0; beat < 14; beat += 1) {
      act(() => {
        vi.advanceTimersByTime(FRAME_HEARTBEAT_INTERVAL_MS)
        dispatchPong(frame)
      })
    }

    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('ends a pong that comes under another capability', async () => {
    const frame = await renderFrame('/repo/forged-pong.html', 'Forged pong')
    act(() => {
      dispatchBootstrap(frame)
      dispatchProtocol(
        frame,
        'openwaggle:inline-visualization:pong',
        'forged-capability-1234567890',
      )
    })

    expect(screen.getByRole('alert')).toHaveTextContent('stopped answering OpenWaggle correctly')
  })
})
