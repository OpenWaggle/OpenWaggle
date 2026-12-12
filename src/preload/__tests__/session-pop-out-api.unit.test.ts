import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { invoke: vi.fn(), send: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
}))

import { ipcRenderer } from 'electron'
import { sessionPopOutApi } from '../session-pop-out-api'

/*
 * Several methods have the same argument types, so a swapped channel would still compile. Each
 * method must call its own channel.
 */
const INVOKED = {
  getSessionPopOutState: 'session-pop-out:get-state',
  openSessionPopOut: 'session-pop-out:open',
  returnSessionPopOut: 'session-pop-out:return',
  takeBackSessionPopOut: 'session-pop-out:take-back',
  closeSessionPopOut: 'session-pop-out:close',
  openInMainWindow: 'session-pop-out:open-in-main-window',
  takeMainWindowNavigationRequest: 'app:take-main-window-navigation-request',
  syncSessionPopOutDrafts: 'session-pop-out:sync-drafts',
  readSessionPopOutDrafts: 'session-pop-out:read-drafts',
  takeReturnedSessionDrafts: 'session-pop-out:take-returned-drafts',
} as const

const HEARD = {
  onSessionPopOutChanged: 'session-pop-out:changed',
  onMainWindowNavigationRequested: 'app:main-window-navigation-requested',
  onSessionPopOutDraftsRequested: 'session-pop-out:drafts-requested',
  onSessionPopOutDraftsReturned: 'session-pop-out:drafts-returned',
} as const

beforeEach(() => vi.clearAllMocks())

describe('the Session pop-out preload methods', () => {
  it('covers every method', () => {
    expect(Object.keys(sessionPopOutApi).toSorted()).toEqual(
      [...Object.keys(INVOKED), ...Object.keys(HEARD)].toSorted(),
    )
  })

  it.each(Object.entries(INVOKED))('%s invokes %s', async (method, channel) => {
    vi.mocked(ipcRenderer.invoke).mockResolvedValueOnce(null)
    const call: unknown = Reflect.get(sessionPopOutApi, method)
    if (typeof call !== 'function') throw new Error(`No method ${method}`)

    await Reflect.apply(call, sessionPopOutApi, [{ sessionId: 'session-1' }])

    expect(ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(channel, { sessionId: 'session-1' })
  })

  it.each(Object.entries(HEARD))('%s listens on %s', (method, channel) => {
    const listen: unknown = Reflect.get(sessionPopOutApi, method)
    if (typeof listen !== 'function') throw new Error(`No method ${method}`)

    Reflect.apply(listen, sessionPopOutApi, [() => undefined])

    expect(ipcRenderer.on).toHaveBeenCalledExactlyOnceWith(channel, expect.any(Function))
  })
})
