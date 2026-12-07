import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  mocks,
  profileAccessOperation,
  resetProfileAccessMocks,
} from './profile-access-handler.harness'
import { required } from '../../test-support/required'

const handler = profileAccessOperation

function rotatedResponse() {
  return {
    contractVersion: 1,
    requestId: 'request',
    idempotencyKey: 'key',
    replayed: false,
    outcome: {
      operation: 'rotate',
      effect: 'profile-rotated',
      profile: {
        id: 'profile-1',
        name: 'reviewer',
        capabilities: ['sessions:read'],
        scope: { all: true },
        authorizationCeiling: 'ask-for-approval',
        revokedAt: null,
        lastAuthenticatedAt: null,
        createdAt: 1,
        updatedAt: 2,
      },
    },
  } as const
}

describe('explicit GUI rotation after an unknown profile outcome', () => {
  beforeEach(resetProfileAccessMocks)

  it('installs the adopted pending credential after a new accepted rotation and disconnects old clients', async () => {
    const credential = 'B'.repeat(43)
    const staged = {
      credential,
      metadata: { kind: 'credential-store', location: '/tmp/profile.credential' },
      recoveryLocation: '/tmp/earlier-create.pending',
      commit: mocks.commit,
      discard: mocks.discard,
    }
    mocks.stage
      .mockResolvedValueOnce({ ...staged, recoveredPending: false })
      .mockResolvedValueOnce({ ...staged, recoveredPending: true })
    mocks.dispatch
      .mockReturnValueOnce(Effect.fail(new Error('Host response lost after creation')))
      .mockImplementationOnce((input) =>
        Effect.succeed({
          contract: 'local-access-v1',
          response: {
            contractVersion: 1,
            requestId: input.payload.request.requestId,
            idempotencyKey: input.payload.request.idempotencyKey,
            replayed: false,
            outcome: {
              operation: 'rotate',
              effect: 'profile-rotated',
              profile: {
                id: 'profile-reviewer',
                name: 'reviewer',
                capabilities: ['sessions:read'],
                scope: { all: true },
                authorizationCeiling: 'ask-for-approval',
                revokedAt: null,
                lastAuthenticatedAt: null,
                createdAt: 1,
                updatedAt: 2,
              },
            },
          },
        }),
      )

    await Effect.runPromise(
      handler(
        {},
        {
          operation: 'create',
          name: 'reviewer',
          capabilities: ['sessions:read'],
          scope: { all: true },
          authorizationCeiling: 'ask-for-approval',
        },
      ).pipe(Effect.flip),
    )
    const response = await Effect.runPromise(
      handler({}, { operation: 'rotate', profileName: 'reviewer' }),
    )

    expect(response).toMatchObject({ replayed: false, outcome: { effect: 'profile-rotated' } })
    expect(required(mocks.stage.mock.calls[1], 'stage call 1')[0]).toMatchObject({
      replace: true,
      recoverAnyPending: true,
    })
    expect(
      required(mocks.dispatch.mock.calls[1], 'dispatch call 1')[0].payload.request.command,
    ).toEqual({
      operation: 'rotate',
      profileName: 'reviewer',
      credential,
    })
    expect(
      required(mocks.dispatch.mock.calls[1], 'dispatch call 1')[0].payload.request.idempotencyKey,
    ).not.toBe(
      required(mocks.dispatch.mock.calls[0], 'dispatch call 0')[0].payload.request.idempotencyKey,
    )
    expect(mocks.commit).toHaveBeenCalledOnce()
    expect(mocks.disconnect).toHaveBeenCalledExactlyOnceWith('profile-reviewer')
    expect(mocks.discard).not.toHaveBeenCalled()
  })

  it('reports accepted-rotation recovery identity when credential installation fails', async () => {
    const commitFailure = new mocks.ProfileCredentialCommitError(
      'credential installation failed',
      '/tmp/protected-rotation.pending',
    )
    mocks.commit.mockRejectedValue(commitFailure)
    mocks.dispatch.mockReturnValue(
      Effect.succeed({
        contract: 'local-access-v1',
        response: {
          contractVersion: 1,
          requestId: 'profile-request',
          idempotencyKey: 'stable-idempotency-key',
          replayed: false,
          outcome: {
            operation: 'rotate',
            effect: 'profile-rotated',
            profile: {
              id: 'profile-reviewer',
              name: 'reviewer',
              capabilities: ['sessions:read'],
              scope: { all: true },
              authorizationCeiling: 'ask-for-approval',
              revokedAt: null,
              lastAuthenticatedAt: null,
              createdAt: 1,
              updatedAt: 2,
            },
          },
        },
      }),
    )

    const error = await Effect.runPromise(
      handler({}, { operation: 'rotate', profileName: 'reviewer' }).pipe(Effect.flip),
    )

    expect(error).toMatchObject({
      code: 'profile_credential_recovery_required',
      operation: 'rotate',
      profileId: 'profile-reviewer',
      profileName: 'reviewer',
      idempotencyKey: 'stable-idempotency-key',
      recoveryLocation: '/tmp/protected-rotation.pending',
      message: expect.stringContaining('was rotated'),
    })
    expect(mocks.disconnect).toHaveBeenCalledExactlyOnceWith('profile-reviewer')
    expect(mocks.discard).not.toHaveBeenCalled()
  })

  it('finishes a rotate whose caller is interrupted while the profile is recorded', async () => {
    const dispatched = vi.fn()
    let finishDispatch: () => void = () => undefined
    const recorded = new Promise<void>((resolve) => {
      finishDispatch = resolve
    })
    mocks.dispatch.mockReturnValue(
      Effect.sync(dispatched).pipe(
        Effect.andThen(Effect.promise(() => recorded)),
        Effect.as({ contract: 'local-access-v1', response: rotatedResponse() }),
      ),
    )
    const fiber = Effect.runFork(handler({}, { operation: 'rotate', profileName: 'reviewer' }))

    await vi.waitFor(() => expect(dispatched).toHaveBeenCalledOnce())
    const interrupted = Effect.runPromise(Fiber.interrupt(fiber))
    finishDispatch()
    await interrupted

    expect(mocks.commit).toHaveBeenCalledOnce()
    expect(mocks.discard).not.toHaveBeenCalled()
    expect(mocks.disconnect).toHaveBeenCalledWith('profile-1')
  })
})
