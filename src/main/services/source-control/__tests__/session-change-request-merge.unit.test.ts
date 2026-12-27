import { SessionId } from '@shared/types/brand'
import type { ChangeRequestActionInput } from '@shared/types/change-request-driver'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureChangeRequestDrivers } from '../change-request-service-runtime'
import { detail, fakeDriver, ok, REPOSITORY } from './change-request-service-fixtures'

const URL = 'https://github.com/acme/app/pull/7'

const { changeRequest, serviceDetails } = vi.hoisted(() => ({
  serviceDetails: vi.fn(),
  changeRequest: {
    title: 'Fix',
    headRef: 'fix',
    baseRef: 'main',
    headCommit: 'abc123',
    merge: { allowed: true, methods: ['squash'], reason: null },
  },
}))

vi.mock('../session-change-requests', async (importOriginal) => {
  const original = await importOriginal<typeof import('../session-change-requests')>()
  const bound = {
    identity: { url: URL, reference: '7' },
    binding: {
      info: { id: 'github' },
      repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'app' },
    },
  }
  return {
    ...original,
    sessionRequestContext: () => Effect.succeed({ bound, resolved: {}, bindings: [] }),
    sessionOwnedChangeRequestUrls: () => Effect.succeed({ urls: new Set([URL]) }),
    serviceDetails,
    verifiedDetails: (_bound: unknown, result: unknown) => result,
  }
})

const { mergeConfirmedSessionChangeRequest } = await import('../session-change-request-merge')

function merge(expectedHeadCommit = 'abc123') {
  const merging = mergeConfirmedSessionChangeRequest(
    SessionId('session-1'),
    '/tmp/repo-merge-service',
    { url: URL, method: 'squash', expectedHeadCommit },
  )
  // The Session store the merge reads is mocked away above.
  return Effect.runPromise(fromAny<Effect.Effect<unknown>, typeof merging>(merging))
}

afterEach(() => configureChangeRequestDrivers(null))
beforeEach(() => {
  serviceDetails
    .mockReset()
    .mockResolvedValue({ result: { ok: true, changeRequest }, account: 'octo' })
})

describe('merging a Session change request through the change-request service', () => {
  it('merges against the confirmed head and answers the merged request', async () => {
    const merged = detail({ url: URL, state: 'merged' })
    const runAction = vi.fn(async () => ok(merged))
    configureChangeRequestDrivers([fakeDriver({ runAction })])

    await expect(merge()).resolves.toEqual({ ok: true, changeRequest: merged })
    const action: ChangeRequestActionInput = {
      action: 'merge',
      method: 'squash',
      expectedHeadCommit: 'abc123',
    }
    expect(runAction).toHaveBeenCalledWith(
      { repository: REPOSITORY, number: 7, workingPath: '/tmp/repo-merge-service' },
      action,
    )
  })

  it('confirms with the credential the merge will use, and says it merged when the read after it fails', async () => {
    const runAction = vi.fn(async () => ok(null))
    configureChangeRequestDrivers([fakeDriver({ runAction })])
    serviceDetails
      .mockResolvedValueOnce({ result: { ok: true, changeRequest }, account: 'octo' })
      .mockResolvedValueOnce({
        result: { ok: false, code: 'unknown', message: 'GitHub did not answer.' },
        account: null,
      })

    await expect(merge()).resolves.toEqual({
      ok: true,
      changeRequest: {
        ...changeRequest,
        state: 'merged',
        merge: { allowed: false, reason: null, methods: [] },
      },
    })
    expect(serviceDetails.mock.calls[0]?.[2]).toEqual({ preparesWrite: true })
    expect(runAction).toHaveBeenCalledTimes(1)
  })

  it("refuses when the head moved during the merge, in the page's words and the provider's noun", async () => {
    configureChangeRequestDrivers([
      fakeDriver({
        runAction: async () => ({
          ok: false,
          code: 'head-moved',
          message: 'Head branch was modified. Review and try the merge again.',
        }),
      }),
    ])

    await expect(merge()).resolves.toEqual({
      ok: false,
      code: 'invalid-target',
      message:
        'New commits arrived, so this pull request was not merged. Look at them, then merge again.',
    })
  })

  it('refuses before asking the host when the head moved since the confirmation', async () => {
    const runAction = vi.fn(async () => ok(detail({ state: 'merged' })))
    configureChangeRequestDrivers([fakeDriver({ runAction })])

    await expect(merge('older')).resolves.toMatchObject({ ok: false, code: 'invalid-target' })
    expect(runAction).not.toHaveBeenCalled()
  })

  it("keeps GitHub's words for a merge its rules refused", async () => {
    configureChangeRequestDrivers([
      fakeDriver({
        runAction: async () => ({
          ok: false,
          code: 'rejected',
          message: 'Required status check "ci" is expected.',
        }),
      }),
    ])

    await expect(merge()).resolves.toEqual({
      ok: false,
      code: 'unknown',
      message: 'Required status check "ci" is expected.',
    })
  })
})
