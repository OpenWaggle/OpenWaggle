import { SessionId } from '@shared/types/brand'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell'

const apiMock = vi.hoisted(() => ({
  registerInlineVisualizationFrame: vi.fn(),
  unregisterInlineVisualizationFrame: vi.fn(),
  saveInlineVisualizationDownload: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

import { InlineVisualization } from '../InlineVisualization'
import {
  activateFrame,
  dispatchFrameMessage,
  visualizationFrame,
} from './inline-visualization-test-helpers'

describe('InlineVisualization Open in browser and modal error resilience', () => {
  beforeEach(() => {
    apiMock.registerInlineVisualizationFrame.mockImplementation(
      async (input: { readonly frameId: string }) => ({
        frameUrl: `openwaggle-visualization://frame-${input.frameId}/document`,
        registrationId: `registration-${input.frameId}`,
      }),
    )
    apiMock.unregisterInlineVisualizationFrame.mockResolvedValue(undefined)
    apiMock.saveInlineVisualizationDownload.mockResolvedValue(true)
    useUIStore.getState().clearToast()
  })

  afterEach(() => {
    cleanup()
    useUIStore.getState().clearToast()
    for (const mock of Object.values(apiMock)) mock.mockReset()
  })

  it('deduplicates in-flight Open in browser clicks and shows a toast on failure', async () => {
    let rejectOpen: ((reason: Error) => void) | undefined
    apiMock.saveInlineVisualizationDownload.mockImplementationOnce(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          rejectOpen = reject
        }),
    )

    render(
      <InlineVisualization
        sessionId={SessionId('session-visualization-1')}
        interactionSessionId={SessionId('session-visualization-1')}
        reference={{ path: '/repo/open-map.html', title: 'Open map' }}
      />,
    )
    const frame = await visualizationFrame('Open map')
    await activateFrame(frame)

    const openButton = screen.getByRole('button', { name: 'Open visualization in browser' })
    fireEvent.click(openButton)
    expect(openButton).toBeDisabled()
    fireEvent.click(openButton)
    expect(apiMock.saveInlineVisualizationDownload).toHaveBeenCalledTimes(1)

    act(() => {
      rejectOpen?.(new Error('No browser configured'))
    })
    await waitFor(() => {
      expect(useUIStore.getState().toastMessage).toContain('No browser configured')
    })
    expect(openButton).not.toBeDisabled()
  })

  it('keeps the modal close button mounted if the frame ends while expanded', async () => {
    render(
      <InlineVisualization
        sessionId={SessionId('session-visualization-1')}
        interactionSessionId={SessionId('session-visualization-1')}
        reference={{ path: '/repo/expanded-map.html', title: 'Expanded map' }}
      />,
    )
    const frame = await visualizationFrame('Expanded map')
    await activateFrame(frame)

    fireEvent.click(screen.getByRole('button', { name: 'Expand visualization' }))
    expect(screen.getByRole('dialog', { name: 'Expanded map' })).toBeInTheDocument()

    act(() => {
      dispatchFrameMessage(
        frame,
        { type: 'openwaggle:inline-visualization:bootstrap' },
        'another-capability-1234567890',
      )
    })

    expect(screen.getByRole('alert')).toHaveTextContent('navigated away')
    expect(screen.queryByRole('button', { name: 'Open visualization in browser' })).toBeNull()
    const closeButton = screen.getByRole('button', { name: 'Close expanded visualization' })
    expect(closeButton).toBeInTheDocument()
    fireEvent.click(closeButton)
    expect(screen.queryByRole('dialog', { name: 'Expanded map' })).toBeNull()
  })
})
