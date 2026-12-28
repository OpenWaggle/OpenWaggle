import { RunId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { executeWaggleRunMock } = vi.hoisted(() => ({ executeWaggleRunMock: vi.fn() }))

vi.mock('../session-host-run-admission', () => ({
  acquireSessionHostRunLease: () => Effect.succeed({ release: () => undefined }),
}))
vi.mock('../session-external-run-coordinator', () => ({
  activatePreparedExternalSessionRun: () =>
    Effect.succeed({ accepted: true, stateRevision: 3, intent: {} }),
  prepareExternalSessionRunReplacement: () =>
    Effect.succeed({ accepted: true, stateRevision: 2, intent: {} }),
  settleExternalSessionRun: () => Effect.succeed({ accepted: true, stateRevision: 4 }),
}))
vi.mock('../waggle-run-service', () => ({ executeWaggleRun: executeWaggleRunMock }))
vi.mock('../session-run-coordinator-supervision', () => ({
  forkSupervisedSessionRuns: () => Effect.void,
}))
vi.mock('../../session-host/session-host-events', () => ({
  publishSessionHostEvent: vi.fn(),
  tryGetSessionHostEventRuntime: vi.fn(() => undefined),
}))

import type { SessionControlSessionState } from '../../domain/session-control/message-aggregate'
import { SessionControlRepositoryError } from '../../errors'
import { ExplicitWaggleOperationJournal } from '../../ports/explicit-waggle-operation-journal'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import { SessionControlOperationJournal } from '../../ports/session-control-operation-journal'
import { SessionProjectionRepository } from '../../ports/session-projection-repository'
import {
  activeWaggleRuns,
  cancelAllSessionRuns,
  interruptExactSessionRun,
  pendingWaggleRuns,
  reserveActiveSessionRun,
} from '../active-session-runs'
import { executeExplicitWaggleCommand } from '../explicit-waggle-command-service'
import { dispatchAdmittedSessionControlCommand } from '../local-session-command-dispatcher'
import {
  controlPayload,
  localUser,
  settingsLayer,
} from './local-session-command-dispatcher.test-support'
import { unusedDispatcherCommandDependencies } from './local-session-command-dispatcher-dependencies.test-support'
import { makePromotionReplacementLayer } from './session-control-promotion-replacement.test-support'

const DEADLOCK_PROBE_MS = 2_000
const WAGGLE_ATTACHMENT = 'attachment-waggle'
const REPLACEMENT_ATTACHMENT = 'attachment-replacement'
const LIVE_RUN_STATES = new Set(['starting', 'active', 'stopping'])

function settlesWithin<A>(promise: Promise<A>, timeoutMs: number) {
  return Promise.race([
    promise.then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
  ])
}

function untilAborted(signal: AbortSignal) {
  return Effect.callback<void>((resume) => {
    if (signal.aborted) return resume(Effect.void)
    signal.addEventListener('abort', () => resume(Effect.void), { once: true })
  })
}

function wagglePayload(sessionId: SessionId) {
  return {
    contract: 'session-waggle-v1',
    request: {
      contractVersion: 1,
      requestId: `request-waggle-${sessionId}`,
      idempotencyKey: `idempotency-waggle-${sessionId}`,
      sessionId,
      payload: { text: 'Run Waggle', attachments: [] },
      model: SupportedModelId('openai/gpt-5.4'),
      config: {
        mode: 'sequential',
        agents: [
          { label: 'A', model: 'openai/gpt-5.4', roleDescription: 'A', color: 'blue' },
          { label: 'B', model: 'openai/gpt-5.4', roleDescription: 'B', color: 'amber' },
        ],
        stop: { stopEarlyOnAgreement: true, maxTurns: 4 },
      },
    },
  } satisfies Extract<LocalSessionCommandPayload, { contract: 'session-waggle-v1' }>
}

/**
 * The Session's attachment store as the SQLite adapter keeps it: `bind` adds, and
 * `cleanupUnreferenced` deletes every bound attachment that no live Run's intent references.
 */
function attachmentStore(state: () => SessionControlSessionState, waggleRunId: () => string) {
  const bound = new Set<string>([WAGGLE_ATTACHMENT])
  const referenced = () => {
    const run = state().run
    if (!LIVE_RUN_STATES.has(run.state) || !('runId' in run)) return new Set<string>()
    if (run.runId === waggleRunId()) return new Set([WAGGLE_ATTACHMENT])
    return new Set('intent' in run ? run.intent.attachmentIds : [])
  }
  const cleanups = vi.fn()
  const layer = Layer.succeed(SessionControlAttachmentService, {
    assertCapacity: () => Effect.void,
    discardUnbound: () => Effect.void,
    prepare: () => Effect.succeed([]),
    bind: (input) =>
      Effect.sync(() => {
        for (const id of input.attachmentIds) bound.add(id)
      }),
    cleanupUnreferenced: () =>
      Effect.sync(() => {
        cleanups()
        const keep = referenced()
        for (const id of bound) if (!keep.has(id)) bound.delete(id)
      }),
    resolve: () => Effect.succeed([]),
    release: () => Effect.void,
  })
  return { bound, cleanups, layer }
}

function startWaggleAndReplace(sessionId: SessionId, options?: { readonly failReplacement: true }) {
  let waggleRunId = ''
  const setup = makePromotionReplacementLayer(
    {
      sessionId,
      revision: 1,
      run: { state: 'idle' },
      followUpQueue: { state: 'running', revision: 0, items: [] },
    },
    {
      interrupt: (input) =>
        Effect.promise(() =>
          interruptExactSessionRun(SessionId(input.sessionId), input.runId),
        ).pipe(
          Effect.map((accepted) =>
            accepted
              ? { accepted: true as const }
              : { accepted: false as const, code: 'run_not_live' as const },
          ),
        ),
    },
  )
  const store = attachmentStore(setup.state, () => waggleRunId)
  // The replacement cannot record its outcome: its claim stands, its Run never starts.
  const failingCompletion = Layer.effect(
    SessionControlOperationJournal,
    SessionControlOperationJournal.pipe(
      Effect.map((journal) => ({
        ...journal,
        complete: () =>
          Effect.fail(new SessionControlRepositoryError({ operation: 'complete-replace' })),
      })),
    ),
  ).pipe(Layer.provide(setup.layer))
  const layer = Layer.mergeAll(
    settingsLayer,
    unusedDispatcherCommandDependencies(),
    setup.layer,
    ...(options?.failReplacement ? [failingCompletion] : []),
    store.layer,
    Layer.succeed(
      SessionProjectionRepository,
      fromPartial({ getOptional: () => Effect.succeed(null) }),
    ),
    Layer.succeed(ExplicitWaggleOperationJournal, {
      claim: () => Effect.succeed({ status: 'claimed' as const }),
      complete: () => Effect.void,
    }),
  )
  // The Waggle's Pi-facing services are module mocks above, so the layer leaves them out.
  const waggle = Effect.runPromise(
    fromAny<Effect.Effect<unknown, Error>, unknown>(
      executeExplicitWaggleCommand({
        caller: { callerId: 'gui:local-user' },
        payload: wagglePayload(sessionId),
      }).pipe(Effect.provide(layer)),
    ),
  )
  /** Once the Waggle holds the Session's Run, replace it the way a Hive `replace` does. */
  const replace = async (registry: typeof activeWaggleRuns) => {
    await vi.waitFor(() => expect(registry.get(sessionId)).toBeDefined())
    waggleRunId = registry.get(sessionId)?.metadata.runId ?? ''
    setup.updateState((current) => ({
      ...current,
      revision: current.revision + 1,
      run: { state: 'active', runId: RunId(waggleRunId) },
    }))
    return Effect.runPromise(
      dispatchAdmittedSessionControlCommand({
        caller: localUser,
        payload: controlPayload({
          operation: 'replace',
          sessionId,
          expectedRunId: waggleRunId,
          input: { text: 'Start over.', attachmentIds: [REPLACEMENT_ATTACHMENT] },
        }),
      }).pipe(Effect.provide(layer)),
    )
  }
  return { waggle, replace, store, setup }
}

describe('replacing a live explicit Waggle Run', () => {
  beforeEach(() => {
    executeWaggleRunMock
      .mockReset()
      .mockImplementation((input: { readonly signal: AbortSignal }) =>
        untilAborted(input.signal).pipe(
          Effect.as({ outcome: 'aborted' as const, newMessages: [] }),
        ),
      )
  })
  afterEach(() => {
    cancelAllSessionRuns()
  })

  it.each([
    ['running', activeWaggleRuns, false],
    ['waiting for the previous Run to stop', pendingWaggleRuns, true],
  ] as const)(
    'settles a Waggle %s and keeps the replacement attachments',
    async (_phase, registry, afterPreviousRun) => {
      const sessionId = SessionId(`session-replace-waggle-${afterPreviousRun ? 'pending' : 'live'}`)
      // A classic Run that does not stop at once keeps the Waggle waiting for the Session writer.
      const previousRun = afterPreviousRun
        ? reserveActiveSessionRun(sessionId, 'run-previous')
        : null
      const { waggle, replace, store, setup } = startWaggleAndReplace(sessionId)
      const replacing = replace(registry)
      try {
        await expect(settlesWithin(replacing, DEADLOCK_PROBE_MS)).resolves.toBe(true)
        await expect(replacing).resolves.toMatchObject({
          response: { outcome: { effect: 'replaced-run', runId: 'run-replacement' } },
        })
        await settlesWithin(waggle, DEADLOCK_PROBE_MS)
        expect(setup.state().run).toMatchObject({ state: 'starting', runId: 'run-replacement' })
        // The replacement keeps what it bound; the Waggle's own attachments are gone.
        expect([...store.bound]).toEqual([REPLACEMENT_ATTACHMENT])
      } finally {
        previousRun?.release()
        // Bounded: a deadlocked pair never settles, and the assertion above already failed.
        await settlesWithin(Promise.all([replacing, waggle]), DEADLOCK_PROBE_MS)
      }
    },
  )

  it('settles a pending Waggle and still runs its pass when the replacement then fails', async () => {
    const sessionId = SessionId('session-replace-waggle-failed')
    const previousRun = reserveActiveSessionRun(sessionId, 'run-previous')
    const { waggle, replace, store } = startWaggleAndReplace(sessionId, { failReplacement: true })
    const replacing = replace(pendingWaggleRuns)
    try {
      await expect(settlesWithin(replacing, DEADLOCK_PROBE_MS)).resolves.toBe(true)
      await expect(replacing).rejects.toMatchObject({ _tag: 'SessionControlRepositoryError' })
      await expect(settlesWithin(waggle, DEADLOCK_PROBE_MS)).resolves.toBe(true)
      // The replacement's cleanup and the pass the Waggle left until after it both ran.
      expect(store.cleanups).toHaveBeenCalledTimes(2)
      expect(pendingWaggleRuns.get(sessionId)).toBeUndefined()
    } finally {
      previousRun.release()
      await settlesWithin(Promise.all([replacing, waggle]), DEADLOCK_PROBE_MS)
    }
  })
})
