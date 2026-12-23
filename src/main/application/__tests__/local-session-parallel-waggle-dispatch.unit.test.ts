/**
 * `parallel-waggle-v1` through the Local Session dispatcher (ADR 0105): the generic capability check
 * classifies it `gui-only` and refuses it for every caller, because the contract authorizes each of
 * its operations itself; the dispatcher routes it to the operation service, a refusal comes back as
 * an outcome, and the connection's abort signal reaches a wait.
 */
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import type { ParallelWaggleOperationCommand } from '@shared/types/parallel-waggle-operations'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  Calls,
  GROUP_ID,
  operationLayers,
  summary,
} from '../parallel-waggle/__tests__/parallel-waggle-operations.test-support'
import {
  authorizeLocalSessionCommand,
  dispatchLocalSessionCommand,
} from '../local-session-command-dispatcher'
import {
  authorizationLayer,
  localUser,
  restrictedCaller,
} from './local-session-command-dispatcher.test-support'

function payload(command: ParallelWaggleOperationCommand) {
  return {
    contract: 'parallel-waggle-v1',
    request: { contractVersion: 1, requestId: 'request-1', command },
  } satisfies LocalSessionCommandPayload
}

const agent = (capabilities: readonly string[]) =>
  fromAny<LocalSessionCallerIdentity, object>({
    callerId: 'session-agent:agent:run',
    profileAuthority: {
      profileId: 'session-agent:agent',
      profileName: 'session-agent:agent',
      capabilities,
      scope: { all: true },
      authorizationCeiling: 'yolo',
    },
  })

/** Dispatches with only the services the Parallel Waggle operations read. */
function dispatch(
  calls: Calls,
  caller: LocalSessionCallerIdentity,
  command: ParallelWaggleOperationCommand,
  signal?: AbortSignal,
) {
  const effect = dispatchLocalSessionCommand({
    caller,
    payload: payload(command),
    ...(signal ? { signal } : {}),
  }).pipe(Effect.provide(operationLayers(calls)))
  return Effect.runPromise(fromAny<Effect.Effect<unknown>, typeof effect>(effect))
}

function outcomeOf(result: unknown) {
  return fromAny<
    {
      readonly contract: string
      readonly response: { readonly outcome: { readonly effect: string } }
    },
    unknown
  >(result)
}

describe('parallel-waggle-v1 through the Local Session dispatcher', () => {
  it('is refused by the generic capability check for every caller, the person and a full profile', async () => {
    for (const caller of [
      localUser,
      restrictedCaller({ capabilities: ['sessions:create', 'sessions:start', 'sessions:read'] }),
    ]) {
      const error = await Effect.runPromise(
        authorizeLocalSessionCommand({ caller, payload: payload({ operation: 'list' }) }).pipe(
          Effect.match({ onFailure: (failure) => failure, onSuccess: () => undefined }),
          Effect.provide(authorizationLayer),
        ),
      )
      expect(error).toMatchObject({ code: 'capability_denied' })
    }
  })

  it('routes the contract to the operation service, which authorizes each operation itself', async () => {
    const calls = new Calls()
    for (const index of [0, 1]) calls.sessions.set(`session-${String(index)}`, '/projects/app')
    const listed = outcomeOf(
      await dispatch(calls, agent(['sessions:discover']), { operation: 'list' }),
    )
    expect(listed).toMatchObject({ contract: 'parallel-waggle-v1' })
    expect(listed.response.outcome.effect).toBe('listed')
    // The same caller without a capability gets an outcome, not a failure of the dispatcher.
    const refused = outcomeOf(
      await dispatch(calls, agent([]), { operation: 'read', groupId: GROUP_ID }),
    )
    expect(refused).toMatchObject({
      contract: 'parallel-waggle-v1',
      response: { outcome: { effect: 'rejected', code: 'capability_denied' } },
    })
  })

  it('hands the connection’s abort signal to a wait, which then ends at once', async () => {
    const calls = new Calls()
    for (const index of [0, 1]) calls.sessions.set(`session-${String(index)}`, '/projects/app')
    calls.inspections = [{ group: summary(['running', 'done']), settled: false }]
    const controller = new AbortController()
    const started = Date.now()
    setTimeout(() => controller.abort(new Error('Local Session client disconnected.')), 50)
    const result = outcomeOf(
      await dispatch(
        calls,
        agent(['sessions:read']),
        { operation: 'wait', groupId: GROUP_ID, timeoutMs: 600_000 },
        controller.signal,
      ),
    )
    expect(result.response.outcome.effect).toBe('group')
    expect(Date.now() - started).toBeLessThan(1500)
  })
})
