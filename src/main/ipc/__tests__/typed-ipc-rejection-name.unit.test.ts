/**
 * A handler that awaits a promise (`Effect.promise`) fails with a defect when the promise rejects.
 * The renderer tells some refusals apart by the error's name, which Electron passes on as text in
 * the invoke's rejection, so the defect must reach it as the same error.
 */
import { isReturnedDraftsPastBoundsRefusal } from '@shared/domain/session-pop-out-refusals'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { required } from '../../test-support/required'

const { ipcMainHandleMock } = vi.hoisted(() => ({ ipcMainHandleMock: vi.fn() }))

vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUiRaw: vi.fn(async () => ({ handled: false })),
}))
vi.mock('electron', () => ({ ipcMain: { handle: ipcMainHandleMock, on: vi.fn() } }))
vi.mock('../../gui-runtime', () => ({
  runGuiEffect: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromise(effect),
  runGuiEffectExit: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromiseExit(effect),
}))

import { ReturnedDraftsPastBoundsError } from '../../session-pop-out-drafts'
import { typedHandle } from '../typed-ipc'

describe('typedHandle', () => {
  it('rejects with the error a handler’s promise rejected with, so the renderer reads its name', async () => {
    typedHandle('session-pop-out:open', () =>
      Effect.promise(() => Promise.reject(new ReturnedDraftsPastBoundsError())),
    )
    const handler = required(ipcMainHandleMock.mock.calls[0], 'session-pop-out:open handler')[1]

    const rejection: unknown = await handler({ sender: {} }, { sessionId: 'session-1' }).then(
      () => null,
      (error: unknown) => error,
    )

    // As Electron passes a handler's rejection on to the renderer's invoke.
    const passedOn = `Error invoking remote method 'session-pop-out:open': ${String(rejection)}`
    expect(isReturnedDraftsPastBoundsRefusal(new Error(passedOn))).toBe(true)
  })
})
