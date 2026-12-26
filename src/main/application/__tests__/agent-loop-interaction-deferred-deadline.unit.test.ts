import { SessionId } from '@shared/types/brand'
import type { AgentTransportEvent } from '@shared/types/stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearAgentLoopInteractionBrokerForTests,
  registerAgentLoopInteractionDeadline,
  requestAgentLoopInteraction,
  submitAgentLoopInteractionResponse,
} from '../agent-loop-interaction-broker'

const sessionId = SessionId('interaction-session')

function confirmInteraction() {
  return {
    interactionId: 'confirm-1',
    sessionId,
    runId: 'run-1',
    kind: 'confirm',
    source: 'pi-ui',
    createdAt: 1,
    title: 'Continue?',
    message: 'Continue with the change?',
    purpose: 'user-input',
  } as const
}

/** A usage-limit pause with an automatic resume scheduled puts the Run's deadline off (#735). */
describe('a deferred deadline for answers', () => {
  beforeEach(() => clearAgentLoopInteractionBrokerForTests())
  afterEach(() => vi.useRealTimers())

  it('keeps the answer that comes while a deferred deadline is being checked', async () => {
    vi.useFakeTimers()
    const onTimeout = vi.fn()
    const release = registerAgentLoopInteractionDeadline({
      runId: 'run-1',
      timeoutMs: 25,
      onTimeout,
    })
    const check = Promise.withResolvers<boolean>()
    const emitted: AgentTransportEvent[] = []
    const pending = requestAgentLoopInteraction({
      interaction: confirmInteraction(),
      onEvent: (event) => emitted.push(event),
      deadlineDeferred: () => check.promise,
    })

    await vi.advanceTimersByTimeAsync(25)
    submitAgentLoopInteractionResponse(
      {
        sessionId,
        runId: 'run-1',
        interactionId: 'confirm-1',
        kind: 'confirm',
        response: { kind: 'confirm', accepted: true },
      },
      { respondent: 'person' },
    )
    check.resolve(false)

    await expect(pending).resolves.toEqual({ kind: 'confirm', accepted: true })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(emitted.filter((event) => event.type === 'agent_interaction_resolved')).toHaveLength(1)
    expect(onTimeout).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    release()
  })

  it('asks a deferred deadline again each minute, and expires once it is no longer deferred', async () => {
    vi.useFakeTimers()
    const onTimeout = vi.fn()
    const release = registerAgentLoopInteractionDeadline({
      runId: 'run-1',
      timeoutMs: 25,
      onTimeout,
    })
    const deadlineDeferred = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const pending = requestAgentLoopInteraction({
      interaction: confirmInteraction(),
      onEvent: vi.fn(),
      deadlineDeferred,
    })
    const expired = expect(pending).rejects.toThrow('The Run interaction deadline expired.')

    await vi.advanceTimersByTimeAsync(25)
    expect(onTimeout).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)

    await expired
    expect(deadlineDeferred).toHaveBeenCalledTimes(2)
    expect(onTimeout).toHaveBeenCalledOnce()
    release()
  })
})
