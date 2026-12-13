import { MessageId, SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import type { WindowRole } from '@shared/window-role-argument'
import { screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStatusStore } from '@/features/sessions/state'
import { queryKeys } from '@/queries/query-keys'
import { setWindowSize } from '@/test-utils/fake-panel-layout'
import {
  POPPED_OUT,
  popOutBridge,
  poppedOutDetail,
  renderPopOutRoot,
  streamingRun,
} from './pop-out-root.test-harness'

/*
 * What the pop-out mounts in place of the main window's workspace lifecycle, seen from the events
 * the main process sends it: it follows its Session as it changes elsewhere, reads its Hive and
 * resources again, and takes part in Desktop notifications.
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

let sequence = 0

/** A Session Host event, each with the next cursor. */
function hostEvent(payload: SessionHostEventPayload) {
  sequence += 1
  ipc.emit('onSessionHostEvent', {
    cursor: { hostInstanceId: 'host', sequence },
    timestamp: 1,
    payload,
  })
}

function answeredElsewhere() {
  const detail: SessionDetail = {
    ...poppedOutDetail(),
    messages: [
      ...poppedOutDetail().messages,
      {
        id: MessageId('assistant-1'),
        role: 'assistant',
        parts: [{ type: 'text', text: 'Done elsewhere.' }],
        createdAt: 2,
      },
    ],
  }
  return detail
}

describe('the Session as it changes elsewhere', () => {
  it('follows a rename, in its header and its window title', async () => {
    await renderPopOutRoot()

    ipc.emit('onSessionTitleUpdated', { sessionId: POPPED_OUT, title: 'Renamed elsewhere' })

    await waitFor(() => expect(document.title).toBe('Renamed elsewhere'))
    expect(screen.getByRole('button', { name: 'Renamed elsewhere' })).toBeTruthy()
  })

  it('reads its Session again when the Host says it changed', async () => {
    await renderPopOutRoot()
    ipc.members.getSessionDetail.mockResolvedValue(answeredElsewhere())

    hostEvent({
      kind: 'session-state-changed',
      sessionId: String(POPPED_OUT),
      stateRevision: 2,
      operation: 'run-settled',
    })

    await waitFor(() => expect(screen.getByText('Done elsewhere.')).toBeTruthy())
  })

  it('shows the status of a Run already going when it opened', async () => {
    ipc.members.listActiveRuns.mockResolvedValue([streamingRun()])

    await renderPopOutRoot()

    await waitFor(() =>
      expect(useSessionStatusStore.getState().getStatus(POPPED_OUT)).toBe('working'),
    )
  })
})

describe('what it reads again', () => {
  it('marks its Hive stale when a Session in it changes', async () => {
    const view = await renderPopOutRoot()
    const hive = queryKeys.sessionHive(POPPED_OUT)
    view.queryClient.setQueryData(hive, { pages: [], pageParams: [] })

    hostEvent({
      kind: 'session-list-changed',
      sessionId: String(POPPED_OUT),
      change: 'updated',
    })

    await waitFor(() => expect(view.queryClient.getQueryState(hive)?.isInvalidated).toBe(true))
  })

  it('marks its resources stale when the Host says they changed', async () => {
    const view = await renderPopOutRoot()
    const resources = ['session-resources', String(POPPED_OUT)]
    view.queryClient.setQueryData(resources, [])

    ipc.emit('onSessionResourcesInvalidated', { sessionId: POPPED_OUT })

    await waitFor(() => expect(view.queryClient.getQueryState(resources)?.isInvalidated).toBe(true))
  })
})

describe('Desktop notifications', () => {
  it('reports the Session it shows, and listens for the sounds it is asked to play', async () => {
    await renderPopOutRoot()

    await waitFor(() =>
      expect(ipc.members.setDesktopNotificationViewingSession).toHaveBeenCalledWith(POPPED_OUT),
    )
    expect(ipc.listening('onDesktopNotificationSound')).toBe(true)
  })
})
