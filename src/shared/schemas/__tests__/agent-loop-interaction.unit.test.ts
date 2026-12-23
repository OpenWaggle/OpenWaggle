import { SchemaParse } from '@shared/schema'
import { agentLoopResponseInputSchema } from '@shared/schemas/agent-loop-interaction'
import { SESSION_INPUT_LIMITS } from '@shared/session-input-limits'
import { AGENT_AUTHORIZATION_DECISION_SCOPES } from '@shared/types/agent-authorization-grants'
import { describe, expect, it } from 'vitest'

/**
 * These decode through the real IPC schema rather than calling the broker directly.
 *
 * A response field that exists on the TypeScript type but not in the schema is silently deleted by
 * Effect Schema, and the union's type annotation hides that from the compiler. That is how the
 * approval scope was lost between the ribbon and the authorization path while every other test
 * stayed green: the unit tests submitted responses to the broker without crossing this boundary.
 */
describe('agentLoopResponseInputSchema', () => {
  const decode = SchemaParse.decodeUnknownSync(agentLoopResponseInputSchema)

  const envelope = {
    interactionId: 'interaction-1',
    kind: 'confirm' as const,
    runId: 'run-1',
    sessionId: 'session-1',
  }

  it.each(AGENT_AUTHORIZATION_DECISION_SCOPES)('preserves the %s decision scope', (scope) => {
    const decoded = decode({ ...envelope, response: { accepted: true, kind: 'confirm', scope } })

    expect(decoded.response).toEqual({ accepted: true, kind: 'confirm', scope })
  })

  // #622 decision 15: the user's edit of a note they approve must reach the save.
  it('preserves the note text the user edited', () => {
    const response = { accepted: true, kind: 'confirm', noteText: 'Lisbon booking QX7K2P' }
    expect(decode({ ...envelope, response }).response).toEqual(response)
  })

  // ADR 0092 & #689: the model (and optional thinking level) or Wait for reset must reach the paused Run.
  it.each([
    { choice: 'continue', model: 'anthropic/claude-opus' },
    { choice: 'continue', model: 'anthropic/claude-opus', thinkingLevel: 'high' },
    { choice: 'wait-for-reset' },
  ])('preserves a usage-limit pause answer: %o', (usageLimit) => {
    const response = { accepted: true, kind: 'confirm', usageLimit }
    expect(decode({ ...envelope, response }).response).toEqual(response)
  })

  it('rejects a usage-limit continue thinking level outside THINKING_LEVELS', () => {
    expect(() =>
      decode({
        ...envelope,
        response: {
          accepted: true,
          kind: 'confirm',
          usageLimit: {
            choice: 'continue',
            model: 'anthropic/claude-opus',
            thinkingLevel: 'ultra',
          },
        },
      }),
    ).toThrow()
  })

  it('omits the scope when the decision carries none', () => {
    const decoded = decode({ ...envelope, response: { accepted: true, kind: 'confirm' } })

    expect(decoded.response).toEqual({ accepted: true, kind: 'confirm' })
  })

  it('rejects a scope outside the declared set instead of dropping it', () => {
    expect(() =>
      decode({ ...envelope, response: { accepted: true, kind: 'confirm', scope: 'forever' } }),
    ).toThrow()
  })

  it('keeps every other response payload intact across the boundary', () => {
    expect(
      decode({ ...envelope, kind: 'select', response: { kind: 'select', selected: 'first' } })
        .response,
    ).toEqual({ kind: 'select', selected: 'first' })
    expect(
      decode({ ...envelope, kind: 'input', response: { kind: 'input', value: 'typed' } }).response,
    ).toEqual({ kind: 'input', value: 'typed' })
    expect(
      decode({ ...envelope, kind: 'editor', response: { kind: 'editor', value: null } }).response,
    ).toEqual({ kind: 'editor', value: null })
    expect(
      decode({ ...envelope, kind: 'notify', response: { acknowledged: true, kind: 'notify' } })
        .response,
    ).toEqual({ acknowledged: true, kind: 'notify' })
    expect(
      decode({ ...envelope, kind: 'custom', response: { kind: 'custom', value: { ok: true } } })
        .response,
    ).toEqual({ kind: 'custom', value: { ok: true } })
  })

  it('rejects oversized interaction text and custom JSON', () => {
    expect(() =>
      decode({
        ...envelope,
        kind: 'input',
        response: {
          kind: 'input',
          value: 'é'.repeat(SESSION_INPUT_LIMITS.persistedTextBytes / 2 + 1),
        },
      }),
    ).toThrow()
    expect(() =>
      decode({
        ...envelope,
        kind: 'custom',
        response: {
          kind: 'custom',
          value: { text: 'x'.repeat(SESSION_INPUT_LIMITS.jsonLength) },
        },
      }),
    ).toThrow()
  })
})
