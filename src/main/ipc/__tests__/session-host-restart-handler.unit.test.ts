import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  typedHandle: vi.fn(),
  broadcastToWindows: vi.fn(),
  restartSessionHostFromWindow: vi.fn(async () => undefined),
  browserWindowFromWebContents: vi.fn((_sender: unknown) => 'settings window'),
}))

vi.mock('../typed-ipc', () => ({ typedHandle: mocks.typedHandle }))
vi.mock('../../utils/broadcast', () => ({ broadcastToWindows: mocks.broadcastToWindows }))
vi.mock('../../desktop-ui', () => ({
  browserWindowFromWebContents: mocks.browserWindowFromWebContents,
}))
vi.mock('../../session-host/gui-session-host-restart-entry', () => ({
  restartSessionHostFromWindow: mocks.restartSessionHostFromWindow,
}))

const { registerSessionHostRestartHandlers } = await import('../session-host-restart-handler')
const { updateStaleSessionHostState } =
  await import('../../session-host/gui-stale-session-host-state')

function handler(channel: string) {
  const handle = mocks.typedHandle.mock.calls.find(([name]) => name === channel)?.[1]
  if (typeof handle !== 'function') throw new Error(`Expected a handler for ${channel}`)
  return (event: unknown) => Effect.runPromise(handle(event))
}

describe('the stale Session Host IPC (ADR 0109)', () => {
  beforeEach(() => {
    mocks.typedHandle.mockClear()
    mocks.broadcastToWindows.mockClear()
    registerSessionHostRestartHandlers()
  })

  it('tells every window once per change, and a window that mounts later reads the same', async () => {
    updateStaleSessionHostState({ stale: true })
    updateStaleSessionHostState({ stale: true })
    updateStaleSessionHostState({ restart: { state: 'failed', message: 'Try again.' } })
    updateStaleSessionHostState({ restart: { state: 'failed', message: 'Try again.' } })

    const expected = { stale: true, restart: { state: 'failed', message: 'Try again.' } }
    expect(mocks.broadcastToWindows.mock.calls).toEqual([
      ['app:stale-session-host-changed', { stale: true, restart: { state: 'idle' } }],
      ['app:stale-session-host-changed', expected],
    ])
    await expect(handler('app:get-stale-session-host')({})).resolves.toEqual(expected)
  })

  it('asks about active Runs on the window whose button was pressed', async () => {
    const event = { sender: 'settings page' }
    await handler('app:restart-session-host')(event)
    expect(mocks.browserWindowFromWebContents).toHaveBeenCalledWith('settings page')
    expect(mocks.restartSessionHostFromWindow).toHaveBeenCalledWith('settings window')
  })
})
