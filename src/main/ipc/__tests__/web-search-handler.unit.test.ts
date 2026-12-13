import { HOST_BACKED_GUI_CHANNELS } from '@shared/types/host-ui-protocol'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { hostHandleMock } = vi.hoisted(() => ({ hostHandleMock: vi.fn() }))

vi.mock('../typed-ipc', () => ({ hostHandle: hostHandleMock }))

import { registerWebSearchHandlers } from '../web-search-handler'

const KEY_CHANNELS = ['web-search:list-keys', 'web-search:save-key', 'web-search:remove-key']

beforeEach(() => {
  hostHandleMock.mockReset()
})

// The Session Host reads the keys when a Run starts and is the one process that writes them
// (ADR 0079); the window only relays Settings > Web search to it.
describe('web search key IPC', () => {
  it('relays each key channel to the Session Host', () => {
    registerWebSearchHandlers()

    expect(hostHandleMock.mock.calls.map(([channel]: readonly unknown[]) => channel)).toEqual(
      KEY_CHANNELS,
    )
    for (const channel of KEY_CHANNELS) expect(HOST_BACKED_GUI_CHANNELS).toContain(channel)
  })
})
