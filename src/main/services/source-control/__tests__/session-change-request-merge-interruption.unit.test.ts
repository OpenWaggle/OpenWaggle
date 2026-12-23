import { GIT_LOCAL_MUTATION_WAIT_LIMIT_MS } from '../../git/git-mutation-bounds'
import { SessionId } from '@shared/types/brand'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { raceHostUiRequestWithSignal } from '../../../application/host-ui-request-cancellation'
import { runWithGitMutationLock } from '../../git/mutation-lock'
import { configureChangeRequestDrivers } from '../change-request-service-runtime'
import { detail, fakeDriver } from './change-request-service-fixtures'

/** As a local mutation waits for another OpenWaggle process. */
const LOCK_WAIT = { waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS }

const URL = 'https://github.com/example/repo/pull/7'

const { merge, verifiedDetailsMock } = vi.hoisted(() => ({
  merge: { started: Promise.withResolvers<void>(), answer: Promise.withResolvers<unknown>() },
  verifiedDetailsMock: vi.fn((_bound: unknown, result: unknown) => result),
}))

const { changeRequest } = vi.hoisted(() => ({
  changeRequest: {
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
      repository: { provider: 'github', host: 'github.com', owner: 'example', repository: 'repo' },
    },
  }
  return {
    ...original,
    sessionRequestContext: () => Effect.succeed({ bound, resolved: {}, bindings: [] }),
    serviceDetails: async () => ({ result: { ok: true, changeRequest }, account: null }),
    sessionOwnedChangeRequestUrls: () => Effect.succeed({ urls: new Set([URL]) }),
    verifiedDetails: (boundRequest: unknown, result: unknown) => {
      const value: unknown = verifiedDetailsMock(boundRequest, result)
      return Reflect.get(Object(value), 'changeRequest') ? changeRequest : value
    },
  }
})

const { mergeConfirmedSessionChangeRequest } = await import('../session-change-request-merge')

/*
 * The merge runs in the Session Host, which races each Host UI request against its connection;
 * the connection aborts when the desktop app quits or dies (ADR 0079). An interrupted merge
 * would release the repository's lock while the provider's merge still runs.
 */
describe('a confirmed change request merge when the desktop app goes away', () => {
  it('holds the repository lock until the provider answered, then verifies the answer', async () => {
    // The merge goes through the change-request service's driver (ADR 0098).
    configureChangeRequestDrivers([
      fakeDriver({
        runAction: () => {
          merge.started.resolve()
          return fromAny(merge.answer.promise)
        },
      }),
    ])
    const connection = new AbortController()
    const request = raceHostUiRequestWithSignal(
      mergeConfirmedSessionChangeRequest(SessionId('session-1'), '/tmp/repo-merge', {
        url: URL,
        method: 'squash',
        expectedHeadCommit: 'abc123',
      }),
      connection.signal,
    )
    // The Session store the merge reads is mocked away above.
    const sent = Effect.runPromise(fromAny<Effect.Effect<unknown>, typeof request>(request)).then(
      () => 'answered',
      () => 'aborted',
    )
    await merge.started.promise
    connection.abort(new Error('The desktop app closed its connection.'))

    const order: string[] = []
    const next = runWithGitMutationLock(
      '/tmp/repo-merge',
      async () => {
        order.push('next mutation')
      },
      LOCK_WAIT,
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    order.push('merge answered')
    const merged = detail({ url: URL, state: 'merged' })
    merge.answer.resolve({ ok: true, value: merged })
    await next
    configureChangeRequestDrivers(null)

    await expect(sent).resolves.toBe('aborted')
    expect(order).toEqual(['merge answered', 'next mutation'])
    expect(verifiedDetailsMock).toHaveBeenLastCalledWith(expect.anything(), {
      ok: true,
      changeRequest: merged,
    })
  })
})
