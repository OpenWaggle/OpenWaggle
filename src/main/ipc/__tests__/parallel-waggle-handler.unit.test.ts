/**
 * The window relays every Parallel Waggle channel and reads no Lineup file itself (ADR 0079,
 * ADR 0100). The operations the Session Host runs are tested in
 * `application/__tests__/host-ui-parallel-waggle-dispatcher.unit.test.ts`.
 */
import { HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS } from '@shared/types/host-ui-revision-39'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { hostHandleMock, typedHandleMock } = vi.hoisted(() => ({
  hostHandleMock: vi.fn(),
  typedHandleMock: vi.fn(),
}))

vi.mock('../typed-ipc', () => ({ hostHandle: hostHandleMock, typedHandle: typedHandleMock }))

import { registerParallelWaggleHandlers } from '../parallel-waggle-handler'

describe('registerParallelWaggleHandlers', () => {
  beforeEach(() => {
    hostHandleMock.mockReset()
    typedHandleMock.mockReset()
  })

  it('relays every channel of revision 39 to the Session Host, and none to the window', () => {
    registerParallelWaggleHandlers()

    expect(hostHandleMock.mock.calls.map(([channel]) => channel)).toEqual([
      ...HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS,
    ])
    expect(typedHandleMock).not.toHaveBeenCalled()
  })
})
