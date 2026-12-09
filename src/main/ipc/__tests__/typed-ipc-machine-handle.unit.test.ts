import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { required } from '../../test-support/required'

const { ipcMainHandleMock, requestGuiMachineMock } = vi.hoisted(() => ({
  ipcMainHandleMock: vi.fn(),
  requestGuiMachineMock: vi.fn(),
}))

vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUiRaw: vi.fn(async () => ({ handled: false })),
}))
vi.mock('electron', () => ({ ipcMain: { handle: ipcMainHandleMock, on: vi.fn() } }))
vi.mock('../../gui-runtime', () => ({
  runGuiEffect: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromise(effect),
  runGuiEffectExit: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromiseExit(effect),
}))
vi.mock('../../session-host/gui-machine-client', () => ({
  requestGuiMachine: requestGuiMachineMock,
}))

import { GuiMachineConnectionUnavailableError } from '../../session-host/gui-machine-request'
import { GuiSessionHostNotAttachedError } from '../gui-session-host-not-attached-error'
import { machineHandle } from '../typed-ipc'

describe('machineHandle', () => {
  beforeEach(() => {
    ipcMainHandleMock.mockReset()
    requestGuiMachineMock.mockReset()
  })

  it('shows a failed call, with the arguments the Host was sent, before the renderer gets it', async () => {
    const seen: unknown[] = []
    machineHandle('terminal:open', {
      prepareRemoteArgs: (_event, input) => [input, '7.0'],
      onRemoteFailure: (error, remoteArgs) => seen.push(error, remoteArgs),
    })
    const handler = required(ipcMainHandleMock.mock.calls[0], 'terminal:open handler')[1]
    const unavailable = new GuiMachineConnectionUnavailableError('terminal:open')
    requestGuiMachineMock.mockRejectedValueOnce(unavailable)

    await expect(handler({ sender: {} }, { terminalId: 'main' })).rejects.toBeInstanceOf(
      GuiSessionHostNotAttachedError,
    )
    expect(seen).toEqual([unavailable, [{ terminalId: 'main' }, '7.0']])
  })
})
