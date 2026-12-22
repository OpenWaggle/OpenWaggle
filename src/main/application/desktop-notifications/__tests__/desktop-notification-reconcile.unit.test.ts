import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { describe, expect, it } from 'vitest'
import { requestedWaggleRunId } from '../../../domain/session-control/root-session-project-reach'
import { session, settled, setup, shownKinds } from './desktop-notification-observer.test-harness'

function approval(sessionId: string, interactionId: string, createdAt: number, message: string) {
  return fromPartial<AgentLoopInteraction>({
    kind: 'confirm',
    interactionId,
    sessionId: SessionId(sessionId),
    runId: `run-${sessionId}`,
    createdAt,
    title: 'Run bash',
    message,
    purpose: 'authorization',
  })
}

function ulPause(sessionId: string, interactionId: string, createdAt: number) {
  return fromPartial<AgentLoopInteraction>({
    kind: 'confirm',
    interactionId,
    sessionId: SessionId(sessionId),
    runId: `run-${sessionId}`,
    createdAt,
    title: 'ChatGPT limit reached',
    message: 'Try again later.',
    purpose: 'user-input',
    usageLimit: {
      limit: 'usage-limit-reached',
      provider: 'openai-codex',
      providerName: 'ChatGPT',
      model: 'openai-codex/model',
      choices: [],
    },
  })
}

describe('DesktopNotificationObserver.reconcile (#692)', () => {
  it('skips unchanged Needs you (preserving revision), upgrades, withdraws, and reconciles usage-limit groups', async () => {
    const { emit, observer, ledger, published, fixture } = setup({
      sessions: {
        keep: session('keep'),
        upgrade: session('upgrade'),
        gone: session('gone'),
        ul1: session('ul1'),
        ul2: session('ul2'),
        ulArchived: session('ulArchived', { archived: true }),
      },
    })

    const keepApproval = approval('keep', 'int-keep', 10, 'ls')
    const upgradeQuestion = fromPartial<AgentLoopInteraction>({
      kind: 'input',
      interactionId: 'int-q',
      sessionId: SessionId('upgrade'),
      runId: 'run-up',
      createdAt: 11,
      title: 'Which branch?',
    })
    const upgradeApproval = approval('upgrade', 'int-a', 12, 'git push')
    const emitRequest = (sessionId: string, interaction: AgentLoopInteraction) =>
      emit(
        fromPartial<SessionHostEventPayload>({
          kind: 'session-transport',
          sessionId,
          event: { type: 'agent_interaction_request', interaction },
        }),
      )

    await emitRequest('keep', keepApproval)
    await emitRequest('upgrade', upgradeQuestion)
    await emitRequest(
      'gone',
      fromPartial<AgentLoopInteraction>({
        kind: 'input',
        interactionId: 'int-gone',
        sessionId: SessionId('gone'),
        runId: 'run-gone',
        createdAt: 13,
        title: 'Question',
      }),
    )
    await emitRequest('ul1', ulPause('ul1', 'u1', 20))

    const keepRevBefore = ledger.get({ kind: 'session', sessionId: 'keep' })?.revision
    const ulRevBefore = ledger.get({
      kind: 'usage-limit',
      provider: 'openai-codex',
      sessionId: 'ul1',
    })?.revision
    const publishedCountBefore = published.length

    await Effect.runPromise(
      observer.reconcile({
        pendingInteractions: [
          keepApproval,
          upgradeQuestion,
          upgradeApproval,
          ulPause('ul1', 'u1', 20),
          ulPause('ulArchived', 'u-arch', 15),
        ],
        settledSince: 0,
        now: 300,
      }),
    )

    expect(ledger.get({ kind: 'session', sessionId: 'keep' })?.revision).toBe(keepRevBefore)
    expect(
      ledger.get({ kind: 'usage-limit', provider: 'openai-codex', sessionId: 'ul1' })?.revision,
    ).toBe(ulRevBefore)
    expect(ledger.get({ kind: 'session', sessionId: 'upgrade' })?.reason).toBe('awaiting-approval')
    expect(ledger.get({ kind: 'session', sessionId: 'gone' })).toBeNull()
    expect(shownKinds(published.slice(publishedCountBefore))).toEqual([
      'shown:awaiting-approval',
      'desktop-notification-withdrawn',
    ])

    await Effect.runPromise(
      observer.reconcile({
        pendingInteractions: [
          keepApproval,
          upgradeApproval,
          ulPause('ul1', 'u1', 20),
          ulPause('ul2', 'u2', 25),
        ],
        settledSince: 0,
        now: 310,
      }),
    )
    expect(
      ledger.get({ kind: 'usage-limit', provider: 'openai-codex', sessionId: 'ul1' }),
    ).toMatchObject({
      body: '2 Sessions waiting',
      target: { kind: 'usage-limit', provider: 'openai-codex', sessionId: 'ul1' },
    })

    fixture.sessions.ul1 = session('ul1', { archived: true })
    await Effect.runPromise(
      observer.reconcile({
        pendingInteractions: [
          keepApproval,
          upgradeApproval,
          ulPause('ul1', 'u1', 20),
          ulPause('ul2', 'u2', 25),
        ],
        settledSince: 0,
        now: 320,
      }),
    )
    expect(
      ledger.get({ kind: 'usage-limit', provider: 'openai-codex', sessionId: 'ul2' }),
    ).toMatchObject({
      body: '1 Session waiting',
      target: { kind: 'usage-limit', provider: 'openai-codex', sessionId: 'ul2' },
    })
  })

  it('normalizes requested-waggle Run ids and skips superseded completed Runs on reconcile', async () => {
    const { emit, observer, ledger } = setup({
      sessions: { root: session('root'), other: session('other') },
      runs: {
        'run-1': { originCallerId: 'gui:local-user', scheduledTaskPolicy: null },
        'run-old': { originCallerId: 'gui:local-user', scheduledTaskPolicy: null },
      },
      latestRuns: { other: { runId: 'run-newer', status: 'active', hiveWake: false } },
      settledRuns: [
        {
          sessionId: 'root',
          runId: 'run-1',
          terminalStatus: 'completed',
          hiveWake: false,
          updatedAt: 200,
        },
        {
          sessionId: 'other',
          runId: 'run-old',
          terminalStatus: 'completed',
          hiveWake: false,
          updatedAt: 200,
        },
      ],
    })

    await emit(settled(requestedWaggleRunId('run-1'), 'completed'), 150)
    const revBefore = ledger.get({ kind: 'session', sessionId: 'root' })?.revision

    await Effect.runPromise(
      observer.reconcile({ pendingInteractions: [], settledSince: 100, now: 300 }),
    )

    expect(ledger.get({ kind: 'session', sessionId: 'root' })?.revision).toBe(revBefore)
    expect(ledger.get({ kind: 'session', sessionId: 'other' })).toBeNull()
  })

  it('keeps existing usage-limit tracking intact when facts.session fails mid-reconcile', async () => {
    const { emit, observer, ledger, fixture } = setup({
      sessions: { ul1: session('ul1'), ul2: session('ul2') },
    })
    await emit(
      fromPartial<SessionHostEventPayload>({
        kind: 'session-transport',
        sessionId: 'ul1',
        event: { type: 'agent_interaction_request', interaction: ulPause('ul1', 'u1', 20) },
      }),
    )
    fixture.failSession = (id) => (id === 'ul2' ? new Error('sqlite busy') : null)
    const exit = await Effect.runPromise(
      Effect.exit(
        observer.reconcile({
          pendingInteractions: [ulPause('ul1', 'u1', 20), ulPause('ul2', 'u2', 25)],
          settledSince: 0,
          now: 300,
        }),
      ),
    )
    expect(Exit.isFailure(exit)).toBe(true)

    fixture.failSession = () => null
    await emit(
      fromPartial<SessionHostEventPayload>({
        kind: 'session-transport',
        sessionId: 'ul1',
        event: { type: 'agent_interaction_resolved', runId: 'run-ul1', interactionId: 'u1' },
      }),
    )
    expect(
      ledger.get({ kind: 'usage-limit', provider: 'openai-codex', sessionId: 'ul1' }),
    ).toBeNull()
  })

  it('replays missed failed and interaction-timeout root Runs and ignores Worker settlements (#696)', async () => {
    const personRun = { originCallerId: 'gui:local-user', scheduledTaskPolicy: null }
    const { observer, ledger } = setup({
      sessions: {
        rootFail: session('rootFail'),
        rootTimeout: session('rootTimeout'),
        worker: session('worker', { parentSessionId: 'rootFail', parentTitle: 'Title rootFail' }),
      },
      runs: {
        'run-fail': personRun,
        'run-timeout': personRun,
        'run-worker-done': personRun,
        'run-worker-fail': personRun,
      },
      settledRuns: [
        {
          sessionId: 'rootFail',
          runId: 'run-fail',
          terminalStatus: 'failed',
          hiveWake: false,
          updatedAt: 200,
        },
        {
          sessionId: 'rootTimeout',
          runId: 'run-timeout',
          terminalStatus: 'interrupted-by-interaction-timeout',
          hiveWake: false,
          updatedAt: 201,
        },
        {
          sessionId: 'worker',
          runId: 'run-worker-done',
          terminalStatus: 'completed',
          hiveWake: false,
          updatedAt: 202,
        },
        {
          sessionId: 'worker',
          runId: 'run-worker-fail',
          terminalStatus: 'failed',
          hiveWake: false,
          updatedAt: 203,
        },
      ],
    })
    await Effect.runPromise(
      observer.reconcile({ pendingInteractions: [], settledSince: 100, now: 300 }),
    )
    expect(ledger.get({ kind: 'session', sessionId: 'rootFail' })?.reason).toBe('failed')
    expect(ledger.get({ kind: 'session', sessionId: 'rootTimeout' })?.reason).toBe(
      'interaction-timeout',
    )
    expect(ledger.get({ kind: 'session', sessionId: 'worker' })).toBeNull()
  })
})
