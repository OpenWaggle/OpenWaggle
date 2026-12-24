/**
 * The window relays every Parallel Waggle channel and reads no Lineup file itself (ADR 0079,
 * ADR 0100). The operations the Session Host runs are tested in
 * `application/__tests__/host-ui-parallel-waggle-dispatcher.unit.test.ts`.
 */
import { HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS } from '@shared/types/host-ui-revision-39'
import { HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS } from '@shared/types/host-ui-revision-40'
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

  it('relays every channel of revisions 39 and 40 to the Session Host, and none to the window', () => {
    registerParallelWaggleHandlers()

    const relayed = hostHandleMock.mock.calls.map(([channel]) => String(channel))
    expect(new Set(relayed)).toEqual(
      new Set([
        ...HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS,
        ...HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS,
      ]),
    )
    expect(relayed).toHaveLength(new Set(relayed).size)
    expect(typedHandleMock).not.toHaveBeenCalled()
  })
})
