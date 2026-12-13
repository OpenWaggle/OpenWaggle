import { SessionId } from '@shared/types/brand'
import type { WindowRole } from '@shared/window-role-argument'
import { screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { setWindowSize } from '@/test-utils/fake-panel-layout'
import {
  POPPED_OUT,
  popOutBridge,
  renderPopOutRoot,
  streamingRun,
  streamingRunBuffer,
} from './pop-out-root.test-harness'

/*
 * A Session can pop out while its Run streams. The pop-out is a new page, so the Run reaches it
 * only through the reconnect its background monitor starts: without it the chat shows the Session
 * idle, without the answer streaming, until the Run settles.
 */
const bridge = vi.hoisted(() => ({ api: {} }))

vi.mock('@/shared/lib/window-role', () => {
  const role: WindowRole = { kind: 'pop-out', sessionId: SessionId('popped-out') }
  return {
    windowRole: () => role,
    popOutSessionId: () => role.sessionId,
    isPopOutWindow: () => true,
  }
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

let ipc: ReturnType<typeof popOutBridge>

beforeEach(() => {
  ipc = popOutBridge()
  bridge.api = ipc.api
  setWindowSize(420, 600)
})

it('shows the answer a Run was streaming when the Session popped out, and its next tokens', async () => {
  ipc.members.listActiveRuns.mockResolvedValue([streamingRun()])
  ipc.members.getBackgroundRun.mockResolvedValue(streamingRunBuffer('Writing the fix'))

  await renderPopOutRoot()

  await waitFor(() => expect(screen.getByText('Writing the fix')).toBeTruthy())
  expect(screen.getByText('Change the files')).toBeTruthy()
  ipc.emit('onAgentEvent', {
    sessionId: POPPED_OUT,
    event: {
      type: 'message_update',
      messageId: 'live-assistant-1',
      role: 'assistant',
      assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: ' now.' },
      timestamp: 5,
    },
  })
  await waitFor(() => expect(screen.getByText('Writing the fix now.')).toBeTruthy())
})
