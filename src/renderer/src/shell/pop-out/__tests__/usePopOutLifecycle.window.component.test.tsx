import { SessionId } from '@shared/types/brand'
import type { WindowRole } from '@shared/window-role-argument'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setWindowSize } from '@/test-utils/fake-panel-layout'
import {
  BRANCH,
  catalogSummary,
  POPPED_OUT,
  PROJECT,
  popOutBridge,
  renderPopOutRoot,
} from './pop-out-root.test-harness'

/*
 * The pop-out's own window: the branch under its title, read again as Runs end, its keyboard, and
 * the controls that open a panel it has not, which give the Session back to the main window.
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

/** Past the debounce of the Git refresh after a Run ends (`useGitRefresh`). */
const GIT_REFRESH = { timeout: 3_000 }

let ipc: ReturnType<typeof popOutBridge>

beforeEach(() => {
  ipc = popOutBridge()
  bridge.api = ipc.api
  setWindowSize(420, 600)
})

describe('its Git status', () => {
  it('shows the branch of its Session’s working tree, and reads it again when a Run ends', async () => {
    setWindowSize(560, 600)
    await renderPopOutRoot()

    await waitFor(() => expect(screen.getByText(`/ ${BRANCH}`)).toBeTruthy())
    expect(ipc.members.getGitStatus).toHaveBeenCalledWith(PROJECT)
    expect(ipc.members.listGitBranches).toHaveBeenCalledWith(PROJECT)
    const reads = ipc.members.getGitStatus.mock.calls.length

    ipc.emit('onAgentEvent', {
      sessionId: POPPED_OUT,
      event: { type: 'agent_end', runId: 'run-1', reason: 'stop', timestamp: 9 },
    })

    await waitFor(
      () => expect(ipc.members.getGitStatus.mock.calls.length).toBeGreaterThan(reads),
      GIT_REFRESH,
    )
    expect(ipc.members.getGitStatus).toHaveBeenLastCalledWith(PROJECT)
  })
})

describe('controls for what it cannot show', () => {
  // Without the pop-out's own controller, Running Workers reached none and did nothing.
  it('gives a Queen back to the main window with her Hive panel on her Running Workers', async () => {
    const queen = catalogSummary({
      lineage: {
        role: 'queen',
        runningWorkerCount: 2,
        directWorkerCount: 2,
        activeDirectWorkerCount: 2,
      },
    })
    ipc = popOutBridge([queen])
    bridge.api = ipc.api
    await renderPopOutRoot(`/sessions/${POPPED_OUT}?branch=b`)

    fireEvent.click(await screen.findByRole('button', { name: /show them in the Hive panel/u }))

    await waitFor(() =>
      expect(ipc.members.returnSessionPopOut).toHaveBeenCalledExactlyOnceWith({
        sessionId: POPPED_OUT,
        search: '?branch=b',
        reveal: { kind: 'running-workers' },
      }),
    )
  })

  it('closes through the controller on Mod+W', async () => {
    await renderPopOutRoot()
    const press = new KeyboardEvent('keydown', {
      key: 'w',
      code: 'KeyW',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })

    act(() => {
      document.body.dispatchEvent(press)
    })

    expect(press.defaultPrevented).toBe(true)
    expect(ipc.members.closeSessionPopOut).toHaveBeenCalledExactlyOnceWith({
      sessionId: POPPED_OUT,
    })
  })
})
