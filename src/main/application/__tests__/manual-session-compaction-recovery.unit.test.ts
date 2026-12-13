import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { AgentTransportEvent } from '@shared/types/stream'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  compactAgentSession: vi.fn(),
  publishSessionHostEvent: vi.fn(),
}))

vi.mock('../agent-session-service', () => ({
  compactAgentSession: mocks.compactAgentSession,
}))
vi.mock('../../session-host/session-host-events', () => ({
  publishSessionHostEvent: mocks.publishSessionHostEvent,
}))

import { activeCompactions, listActiveCompactions } from '../active-session-runs'
import { dispatchHostUiRequest } from '../host-ui-request-dispatcher'
import {
  executeManualSessionCompaction,
  executeManualSessionCompactionCancellation,
} from '../manual-session-compaction-service'

const SESSION_ID = SessionId('manual-compaction-recovery-session')
const MODEL = SupportedModelId('openai/gpt-5.4')

function cancelCompaction(callerId = 'gui:local-user') {
  return Effect.runPromise(
    executeManualSessionCompactionCancellation({
      caller: { callerId },
      payload: {
        contract: 'local-compaction-cancel-v1',
        request: { requestId: 'cancel-request', sessionId: SESSION_ID },
      },
    }),
  )
}

function compact() {
  return Effect.runPromise(
    fromAny<Effect.Effect<unknown, Error>, unknown>(
      executeManualSessionCompaction({
        caller: { callerId: 'gui:local-user' },
        payload: {
          contract: 'local-compaction-v1',
          request: { requestId: 'compact-recovery', sessionId: SESSION_ID, model: MODEL },
        },
      }),
    ),
  )
}

describe('owner manual compaction recovery', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset()
  })

  it('emits a terminal compaction event when persistence fails after kernel success', async () => {
    const successfulEnd: AgentTransportEvent = {
      type: 'compaction_end',
      reason: 'manual',
      result: { summary: 'Compacted context' },
      aborted: false,
      willRetry: false,
      timestamp: 2,
    }
    mocks.compactAgentSession.mockImplementation((input) =>
      Effect.gen(function* () {
        input.onEvent({ type: 'compaction_start', reason: 'manual', timestamp: 1 })
        input.onEvent(successfulEnd)
        return yield* Effect.fail(new Error('snapshot persistence failed'))
      }),
    )

    await expect(compact()).rejects.toThrow('snapshot persistence failed')

    expect(mocks.publishSessionHostEvent).toHaveBeenLastCalledWith({
      kind: 'session-transport',
      sessionId: SESSION_ID,
      event: expect.objectContaining({
        type: 'compaction_end',
        reason: 'manual',
        aborted: true,
        willRetry: false,
        errorMessage: expect.stringContaining('snapshot persistence failed'),
      }),
    })
    expect(activeCompactions.has(SESSION_ID)).toBe(false)
  })

  it('lists a manual compaction as active until it settles', async () => {
    let finishCompaction: (() => void) | undefined
    mocks.compactAgentSession.mockImplementation((input) =>
      Effect.callback<void>((resume) => {
        input.onEvent({ type: 'compaction_start', reason: 'manual', timestamp: 7 })
        finishCompaction = () => resume(Effect.void)
      }),
    )
    const pending = compact()
    await vi.waitFor(() => expect(activeCompactions.has(SESSION_ID)).toBe(true))

    expect(listActiveCompactions()).toContainEqual({
      activity: 'compaction',
      sessionId: SESSION_ID,
      model: MODEL,
      reason: 'manual',
      startedAt: expect.any(Number),
    })

    const activities = await Effect.runPromise(
      fromAny<Effect.Effect<unknown, Error>, unknown>(
        dispatchHostUiRequest({
          caller: { callerId: 'gui:local-user' },
          request: {
            contractVersion: 1,
            requestId: 'restore-active-compaction',
            channel: 'agent:list-active-runs',
            args: [],
          },
        }),
      ),
    )
    expect(activities).toMatchObject({
      response: {
        channel: 'agent:list-active-runs',
        result: {
          kind: 'value',
          value: [expect.objectContaining({ activity: 'compaction', sessionId: SESSION_ID })],
        },
      },
    })

    finishCompaction?.()
    await pending
    expect(activeCompactions.has(SESSION_ID)).toBe(false)
  })

  it('releases ownership before terminal delivery even when preflight fails before Pi starts', async () => {
    mocks.compactAgentSession.mockReturnValue(Effect.fail(new Error('preflight failed')))
    mocks.publishSessionHostEvent.mockImplementation(() => {
      expect(activeCompactions.has(SESSION_ID)).toBe(false)
    })

    await expect(compact()).rejects.toThrow('preflight failed')

    expect(mocks.publishSessionHostEvent).toHaveBeenCalledExactlyOnceWith({
      kind: 'session-transport',
      sessionId: SESSION_ID,
      event: expect.objectContaining({ type: 'compaction_end', reason: 'manual', aborted: true }),
    })
  })

  it('cancels the owner-side manual compaction for the GUI only, and reports when none is running', async () => {
    let compactionSignal: AbortSignal | undefined
    mocks.compactAgentSession.mockImplementation((input) =>
      Effect.callback<void>((resume) => {
        compactionSignal = input.signal
        input.signal.addEventListener('abort', () => resume(Effect.void), { once: true })
      }),
    )
    const pending = compact()
    await vi.waitFor(() => expect(activeCompactions.has(SESSION_ID)).toBe(true))

    await expect(cancelCompaction('cli:external')).rejects.toThrow('authenticated local GUI caller')
    expect(compactionSignal?.aborted).toBe(false)
    await expect(cancelCompaction()).resolves.toEqual({
      contract: 'local-compaction-cancel-v1',
      response: { requestId: 'cancel-request', sessionId: SESSION_ID, cancelled: true },
    })
    expect(compactionSignal?.aborted).toBe(true)
    await pending.catch(() => undefined)
    expect(activeCompactions.has(SESSION_ID)).toBe(false)
    await expect(cancelCompaction()).resolves.toMatchObject({ response: { cancelled: false } })
  })
})
