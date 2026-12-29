import { VISUALIZATION_CHECK_STATUS_EVENT } from '@shared/constants/visualization-check'
import { SessionId } from '@shared/types/brand'
import { cleanup, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearInlineVisualizationStatesForTests } from '../../state/inline-visualization-state'
import {
  trackVisualizationCheckStatus,
  useVisualizationCheckStatusStore,
} from '../../state/visualization-check-status-store'
import { clearPinnedInlineVisualizationFramesForTests } from '../inline-visualization-frame-retention'
import { visualizationFrame } from './inline-visualization-test-helpers'

const apiMock = vi.hoisted(() => ({
  registerInlineVisualizationFrame: vi.fn(),
  unregisterInlineVisualizationFrame: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

import { InlineVisualization } from '../InlineVisualization'

const SESSION_ID = SessionId('session-check-status')
const PATH = '/repo/check-status.html'
const TITLE = 'Check status map'

function setStatus(state: 'checking' | 'fixing' | 'idle', sessionId = SESSION_ID, path = PATH) {
  act(() => {
    trackVisualizationCheckStatus(sessionId, {
      type: 'custom',
      name: VISUALIZATION_CHECK_STATUS_EVENT,
      value: { sourcePath: path, state },
      timestamp: 1,
    })
  })
}

describe('InlineVisualization Host check status', () => {
  beforeEach(() => {
    apiMock.registerInlineVisualizationFrame.mockImplementation(
      async (input: { readonly frameId: string }) => ({
        frameUrl: `openwaggle-visualization://frame-${input.frameId}/document`,
        registrationId: `registration-${input.frameId}`,
      }),
    )
    apiMock.unregisterInlineVisualizationFrame.mockResolvedValue(undefined)
    render(
      <InlineVisualization
        sessionId={SESSION_ID}
        interactionSessionId={SESSION_ID}
        reference={{ path: PATH, title: TITLE }}
      />,
    )
  })

  afterEach(() => {
    cleanup()
    clearInlineVisualizationStatesForTests()
    clearPinnedInlineVisualizationFramesForTests()
    useVisualizationCheckStatusStore.setState({ byKey: new Map() })
    for (const mock of Object.values(apiMock)) mock.mockReset()
  })

  it('shows Checking… and then Fixing… over the frame, and clears them', async () => {
    await visualizationFrame(TITLE)
    expect(screen.queryByText('Checking…')).toBeNull()

    setStatus('checking')
    expect(screen.getByText('Checking…')).toBeInTheDocument()
    // The frame stays mounted, so what the person arranged in it is not lost.
    expect(await visualizationFrame(TITLE)).toBeInTheDocument()

    setStatus('fixing')
    expect(screen.queryByText('Checking…')).toBeNull()
    expect(screen.getByText('Fixing…')).toBeInTheDocument()

    setStatus('idle')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows nothing for another source or another Session', async () => {
    await visualizationFrame(TITLE)

    setStatus('checking', SESSION_ID, '/repo/other.html')
    setStatus('fixing', SessionId('session-other'))

    expect(screen.queryByRole('status')).toBeNull()
  })

  it('keys check status on interactionSessionId for forked Sessions and hides it when null', async () => {
    cleanup()
    const ancestorSessionId = SessionId('session-ancestor')
    const forkedSessionId = SessionId('session-forked')
    const { rerender } = render(
      <InlineVisualization
        sessionId={ancestorSessionId}
        interactionSessionId={forkedSessionId}
        reference={{ path: PATH, title: TITLE }}
      />,
    )
    await visualizationFrame(TITLE)

    setStatus('checking', ancestorSessionId)
    expect(screen.queryByRole('status')).toBeNull()

    setStatus('fixing', forkedSessionId)
    expect(screen.getByText('Fixing…')).toBeInTheDocument()

    rerender(
      <InlineVisualization
        sessionId={ancestorSessionId}
        interactionSessionId={null}
        reference={{ path: PATH, title: TITLE }}
      />,
    )
    expect(screen.queryByRole('status')).toBeNull()
  })
})
