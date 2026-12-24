import { ParallelWaggleGroupId, SessionId } from '@shared/types/brand'
import type { WindowRole } from '@shared/window-role-argument'
import { waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { setWindowSize } from '@/test-utils/fake-panel-layout'
import { popOutBridge, renderPopOutRoot } from './pop-out-root.test-harness'

/*
 * The pop-out offers Ask other models on its messages, which reads the groups and the Sessions a
 * group holds. The shell keeps both current, as the main window's does, from the Host's group
 * events.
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

function publishRemoval() {
  ipc.emit('onSessionHostEvent', {
    cursor: { hostInstanceId: 'host', sequence: 1 },
    timestamp: 1,
    payload: {
      kind: 'parallel-waggle-group-changed',
      event: { type: 'removed', groupId: ParallelWaggleGroupId('group-1'), reason: 'archived' },
    },
  })
}

it('reads the held Sessions again when a group is removed', async () => {
  await renderPopOutRoot()
  await waitFor(() => expect(ipc.members.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(1))

  publishRemoval()

  await waitFor(() => expect(ipc.members.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(2))
})
