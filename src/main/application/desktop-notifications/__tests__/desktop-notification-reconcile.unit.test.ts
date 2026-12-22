import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import type { AgentTransportEvent } from '@shared/types/stream'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { requestedWaggleRunId } from '../../../domain/session-control/root-session-project-reach'
import { observesDesktopNotificationEvent } from '../desktop-notification-observer'
import { session, settled, setup, shownKinds } from './desktop-notification-observer.test-harness'

function transportEvent(
  kind: 'session-transport' | 'session-waggle-transport',
  event: Parameters<typeof fromPartial<AgentTransportEvent>>[0],
) {
  return fromPartial<SessionHostEventPayload>({ kind, sessionId: 's1', event })
}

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

describe('observesDesktopNotificationEvent (#692)', () => {
  const accepted: readonly (readonly [string, SessionHostEventPayload])[] = [
    ['session-state-changed', fromPartial({ kind: 'session-state-changed', sessionId: 's1' })],
    ['session-list-changed', fromPartial({ kind: 'session-list-changed', sessionId: 's1' })],
    ...(['session-transport', 'session-waggle-transport'] as const).flatMap((kind) => [
      [`${kind} agent_start`, transportEvent(kind, { type: 'agent_start' })] as const,
      [
        `${kind} message_update text_end`,
        transportEvent(kind, {
          type: 'message_update',
          assistantMessageEvent: { type: 'text_end' },
        }),
      ] as const,
      [
        `${kind} assistant message_end with error`,
        transportEvent(kind, { type: 'message_end', role: 'assistant', errorMessage: 'boom' }),
      ] as const,
      [
        `${kind} agent_interaction_request`,
        transportEvent(kind, { type: 'agent_interaction_request' }),
      ] as const,
      [
        `${kind} agent_interaction_resolved`,
        transportEvent(kind, { type: 'agent_interaction_resolved' }),
      ] as const,
    ]),
  ]

  const rejected: readonly (readonly [string, SessionHostEventPayload])[] = [
    [
      'transport text_delta',
      transportEvent('session-transport', {
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta' },
      }),
    ],
    [
      'transport toolcall_delta',
      transportEvent('session-transport', {
        type: 'message_update',
        assistantMessageEvent: { type: 'toolcall_delta' },
      }),
    ],
    [
      'transport thinking_delta',
      transportEvent('session-transport', {
        type: 'message_update',
        assistantMessageEvent: { type: 'thinking_delta' },
      }),
    ],
    [
      'transport assistant message_end without error',
      transportEvent('session-transport', { type: 'message_end', role: 'assistant' }),
    ],
    [
      'transport user message_end with error',
      transportEvent('session-transport', {
        type: 'message_end',
        role: 'user',
        errorMessage: 'ignored',
      }),
    ],
    [
      'transport tool_execution_end',
      transportEvent('session-transport', { type: 'tool_execution_end' }),
    ],
    ['transport agent_end', transportEvent('session-transport', { type: 'agent_end' })],
    [
      'waggle text_delta',
      transportEvent('session-waggle-transport', {
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta' },
      }),
    ],
    [
      'waggle tool_execution_end',
      transportEvent('session-waggle-transport', { type: 'tool_execution_end' }),
    ],
    ...(
      [
        'session-worktree-launch',
        'session-waggle-turn',
        'desktop-notification-shown',
        'desktop-notification-withdrawn',
        'semantic-discovery-readiness-changed',
        'default-thinking-level-changed',
        'session-title-model-refused',
        'session-deletion-kept-worktree',
        'client-request',
        'provider-sign-in-status',
        'git-operation-progress',
        'worktree-inventory-changed',
        'memory-providers-changed',
        'session-export-changed',
      ] as const
    ).map((kind) => [kind, fromPartial<SessionHostEventPayload>({ kind })] as const),
  ]

  it.each(accepted)('accepts %s', (_label, payload) => {
    expect(observesDesktopNotificationEvent(payload)).toBe(true)
  })

  it.each(rejected)('rejects %s', (_label, payload) => {
    expect(observesDesktopNotificationEvent(payload)).toBe(false)
  })
})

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
})
