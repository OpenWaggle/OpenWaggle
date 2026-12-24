import { SessionId } from '@shared/types/brand'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { WindowRole } from '@shared/window-role-argument'
import { waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  attempt,
  createGroup,
  GPT,
  OPUS,
} from '@/features/parallel-waggle/__tests__/parallel-waggle-groups.test-support'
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

function publish(group: ParallelWaggleGroupSummary) {
  ipc.emit('onSessionHostEvent', {
    cursor: { hostInstanceId: 'host', sequence: 1 },
    timestamp: 1,
    payload: { kind: 'parallel-waggle-group-changed', event: { type: 'upserted', group } },
  })
}

it('reads the held Sessions again when a group the pop-out has not seen is published', async () => {
  await renderPopOutRoot()
  await waitFor(() => expect(ipc.members.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(1))

  publish(createGroup({ members: [attempt('a1', OPUS, 0), attempt('a2', GPT, 1)] }))

  await waitFor(() => expect(ipc.members.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(2))
})
