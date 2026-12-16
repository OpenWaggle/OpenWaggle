import { SessionId } from '@shared/types/brand'
import type { AgentTransportEvent } from '@shared/types/stream'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  grantPendingAuthorizationsForSession,
  grantPendingAuthorizationsWhereFullAccess,
} from '../agent-loop-authorization-grants'
import {
  clearAgentLoopInteractionBrokerForTests,
  listPendingAgentLoopInteractions,
  requestAgentLoopInteraction,
  submitAgentLoopInteractionResponse,
} from '../agent-loop-interaction-broker'

/** A note approval only a person answers (ADR 0088, amended 2026-12-16). */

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

function noteApproval() {
  return {
    ...confirmInteraction(),
    title: 'Save this note?',
    message: 'Flies to Lisbon on Tuesdays',
    respondents: 'person',
    note: { change: 'save', text: 'Flies to Lisbon on Tuesdays', reason: 'Read a web page.' },
  } as const
}

describe('an interaction only a person answers', () => {
  beforeEach(() => {
    clearAgentLoopInteractionBrokerForTests()
  })

  it('is never answered by full access, whatever its purpose', async () => {
    const emitted: AgentTransportEvent[] = []
    // Even marked as an authorization, an interaction only a person answers stays pending.
    for (const purpose of ['user-input', 'authorization'] as const) {
      clearAgentLoopInteractionBrokerForTests()
      emitted.length = 0
      const pending = requestAgentLoopInteraction({
        interaction: { ...noteApproval(), purpose },
        onEvent: (event) => emitted.push(event),
      })
      let settled = false
      void pending.then(() => {
        settled = true
      })

      expect(grantPendingAuthorizationsForSession({ sessionId })).toBe(0)
      await expect(grantPendingAuthorizationsWhereFullAccess(async () => 'yolo')).resolves.toBe(0)
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(settled).toBe(false)
      expect(listPendingAgentLoopInteractions(sessionId)).toHaveLength(1)
      expect(emitted.filter((event) => event.type === 'agent_interaction_resolved')).toEqual([])
    }
  })

  const answer = {
    sessionId,
    runId: 'run-1',
    interactionId: 'confirm-1',
    kind: 'confirm',
    response: { kind: 'confirm', accepted: true },
  } as const

  it('refuses automation and stays pending until the person answers', async () => {
    const emitted: AgentTransportEvent[] = []
    const pending = requestAgentLoopInteraction({
      interaction: noteApproval(),
      onEvent: (event) => emitted.push(event),
    })

    for (const channel of ['response', 'approval', undefined] as const) {
      expect(
        submitAgentLoopInteractionResponse(answer, {
          respondent: 'automation',
          ...(channel === undefined ? {} : { channel }),
        }),
      ).toEqual({
        ok: false,
        error: {
          code: 'interaction-requires-person',
          message: 'Only a person can answer a note approval; it is waiting in the app.',
        },
      })
    }
    expect(listPendingAgentLoopInteractions(sessionId)).toHaveLength(1)
    expect(emitted.filter((event) => event.type === 'agent_interaction_resolved')).toEqual([])

    expect(
      submitAgentLoopInteractionResponse(answer, { respondent: 'person', channel: 'response' }),
    ).toEqual({ ok: true, interactionId: 'confirm-1', status: 'resolved' })
    await expect(pending).resolves.toEqual({ kind: 'confirm', accepted: true })
  })

  it('leaves every other interaction to any caller holding the capability', async () => {
    const pending = requestAgentLoopInteraction({
      interaction: confirmInteraction(),
      onEvent: () => undefined,
    })

    expect(
      submitAgentLoopInteractionResponse(answer, { respondent: 'automation', channel: 'response' }),
    ).toEqual({ ok: true, interactionId: 'confirm-1', status: 'resolved' })
    await expect(pending).resolves.toEqual({ kind: 'confirm', accepted: true })
  })
})
