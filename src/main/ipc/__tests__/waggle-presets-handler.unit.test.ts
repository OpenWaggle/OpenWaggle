/**
 * The window relays the Waggle preset channels and reads no preset file itself (ADR 0079). The
 * operations the Session Host runs are tested against real files in
 * `application/__tests__/host-ui-config-dispatcher.unit.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { hostHandleMock, typedHandleMock } = vi.hoisted(() => ({
  hostHandleMock: vi.fn(),
  typedHandleMock: vi.fn(),
}))

vi.mock('../typed-ipc', () => ({ hostHandle: hostHandleMock, typedHandle: typedHandleMock }))

import { registerWagglePresetsHandlers } from '../waggle-presets-handler'

describe('registerWagglePresetsHandlers', () => {
  beforeEach(() => {
    hostHandleMock.mockReset()
    typedHandleMock.mockReset()
  })

  it('relays listing, saving and deleting presets to the Session Host', () => {
    registerWagglePresetsHandlers()

    expect(hostHandleMock.mock.calls).toEqual([
      ['waggle-presets:list'],
      ['waggle-presets:save'],
      ['waggle-presets:delete'],
    ])
    expect(typedHandleMock).not.toHaveBeenCalled()
  })
})
