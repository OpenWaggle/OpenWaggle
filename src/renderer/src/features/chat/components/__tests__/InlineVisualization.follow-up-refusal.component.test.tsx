import { SessionId } from '@shared/types/brand'
import { render, renderHook, waitFor } from '@testing-library/react'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearInlineVisualizationStatesForTests } from '../../state/inline-visualization-state'

const apiMock = vi.hoisted(() => ({
  showConfirm: vi.fn(),
  registerInlineVisualizationFrame: vi.fn(),
  unregisterInlineVisualizationFrame: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

import { useVisualizationFollowUpDispatcher } from '../../hooks/useVisualizationFollowUpDispatcher'
import { modelSendRefusal } from '../../lib/message-delivery'
import { InlineVisualization } from '../InlineVisualization'
import {
  activateFrame,
  dispatchFrameMessage,
  frameOrigin,
  visualizationFrame,
  visualizationFrameWindow,
} from './inline-visualization-test-helpers'

const SIGNED_OUT =
  'Claude Fable 5 needs a sign-in to Anthropic. Connect Anthropic in Settings > Connections, or choose another model.'

afterEach(() => {
  for (const mock of Object.values(apiMock)) mock.mockReset()
  apiMock.unregisterInlineVisualizationFrame.mockResolvedValue(undefined)
  clearInlineVisualizationStatesForTests()
})

// Review B, round 9: a follow-up the window refused (here, a signed-out model) told the
// visualization it did not go, and the person saw no reason, unlike a starter prompt or a Retry.
describe('a visualization follow-up the window refuses', () => {
  it('says why in a toast and still tells the visualization it was not accepted', async () => {
    const sessionId = SessionId('session-follow-up-refused')
    const showToast = vi.fn()
    const send = vi.fn(async () => {
      throw modelSendRefusal(new Error(SIGNED_OUT), 'anthropic/claude-fable-5')
    })
    apiMock.registerInlineVisualizationFrame.mockImplementation(
      async (input: { readonly frameId: string }) => ({
        frameUrl: `openwaggle-visualization://frame-${input.frameId}/document`,
        registrationId: `registration-${input.frameId}`,
      }),
    )
    apiMock.unregisterInlineVisualizationFrame.mockResolvedValue(undefined)
    apiMock.showConfirm.mockResolvedValue(true)
    renderHook(() =>
      useVisualizationFollowUpDispatcher({
        sessionId,
        status: 'ready',
        send,
        enqueue: vi.fn(),
        showToast,
      }),
    )
    render(
      <InlineVisualization
        sessionId={sessionId}
        interactionSessionId={sessionId}
        reference={{ path: '/repo/follow-up-map.html', title: 'Follow-up map' }}
      />,
    )
    const frame = await visualizationFrame('Follow-up map')
    await activateFrame(frame)
    const postMessage = vi.spyOn(visualizationFrameWindow(frame), 'postMessage')

    act(() => {
      dispatchFrameMessage(frame, {
        type: 'openwaggle:inline-visualization:follow-up',
        requestId: 'refused-follow-up-request',
        prompt: 'Investigate the selected service.',
      })
    })

    await waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith(
        {
          type: 'openwaggle:inline-visualization:follow-up-result',
          requestId: 'refused-follow-up-request',
          accepted: false,
        },
        frameOrigin(frame),
      )
    })
    expect(send).toHaveBeenCalledTimes(1)
    expect(showToast).toHaveBeenCalledExactlyOnceWith(`Follow-up not sent: ${SIGNED_OUT}`)
    postMessage.mockRestore()
  })
})
