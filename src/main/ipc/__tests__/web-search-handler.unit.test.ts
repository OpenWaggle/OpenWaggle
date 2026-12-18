import { HOST_BACKED_GUI_CHANNELS } from '@shared/types/host-ui-protocol'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { hostHandleMock, typedHandleMock } = vi.hoisted(() => ({
  hostHandleMock: vi.fn(),
  typedHandleMock: vi.fn(),
}))

vi.mock('../typed-ipc', () => ({ hostHandle: hostHandleMock, typedHandle: typedHandleMock }))

import { registerWebSearchHandlers } from '../web-search-handler'

const KEY_CHANNELS = ['web-search:list-keys', 'web-search:save-key', 'web-search:remove-key']

beforeEach(() => {
  hostHandleMock.mockReset()
  typedHandleMock.mockReset()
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

  it('answers which keys and secrets to enter again itself, from its record of the move', () => {
    registerWebSearchHandlers()

    expect(typedHandleMock.mock.calls.map(([channel]: readonly unknown[]) => channel)).toEqual([
      'secrets:unopened',
    ])
    expect(HOST_BACKED_GUI_CHANNELS).not.toContain('secrets:unopened')
  })
})
