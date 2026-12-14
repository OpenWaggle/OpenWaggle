import { describe, expect, it } from 'vitest'
import {
  assertSuccessfulMcpSessionResult,
  mcpLocalRefusal,
  mcpThrownRefusal,
} from '../openwaggle-mcp-refusal-message'
import { LocalSessionClientProtocolError } from '../session-host/local-session-client-protocol-error'

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** Every refusal of the `openwaggle_hive` tool starts with its code and kind (ADR 0063). */
describe('openwaggle_hive refusal messages', () => {
  it('names the kind of a refusal the Session Host threw', () => {
    expect(
      messageOf(
        mcpThrownRefusal(
          new LocalSessionClientProtocolError(
            'target_scope_denied',
            'Session command refused (target_scope_denied): outside scope.',
            { errorKind: 'authorization' },
          ),
        ),
      ),
    ).toBe(
      'target_scope_denied (authorization): Session command refused (target_scope_denied): outside scope.',
    )
    // An older Session Host's frame has no kind: the table names it.
    expect(
      messageOf(mcpThrownRefusal(new LocalSessionClientProtocolError('capability_denied', 'No.'))),
    ).toBe('capability_denied (authorization): No.')
  })

  it('leaves other failures alone and names the kind of its own refusals', () => {
    const failure = new Error('socket closed')
    expect(mcpThrownRefusal(failure)).toBe(failure)
    expect(messageOf(mcpLocalRefusal('session_not_found', 'Gone.'))).toBe(
      'session_not_found (not_found): Gone.',
    )
  })

  // An agent that hands a Session off through the tool read "handoff was rejected." and nothing
  // of what the Host said: which submodule, which file, which other process.
  it('gives a rejected mutation’s own sentence to the agent that asked', () => {
    const sentence =
      'Another OpenWaggle process (number 4127) is changing the Git repository at /repository/.git and did not finish within 15 minutes. Try again when it has finished.'

    expect(() =>
      assertSuccessfulMcpSessionResult({
        contract: 'session-control-v2',
        response: {
          contractVersion: 2,
          requestId: 'busy',
          idempotencyKey: 'busy',
          replayed: false,
          outcome: {
            operation: 'handoff',
            effect: 'rejected',
            sessionId: 'session-1',
            code: 'workspace_repository_busy',
            kind: 'conflict',
            message: sentence,
          },
        },
      }),
    ).toThrow(new Error(`workspace_repository_busy (conflict): ${sentence}`))
  })

  it('says only that the operation was rejected when the refusal carries an empty sentence', () => {
    expect(() =>
      assertSuccessfulMcpSessionResult({
        contract: 'session-control-v2',
        response: {
          contractVersion: 2,
          requestId: 'empty',
          idempotencyKey: 'empty',
          replayed: false,
          outcome: {
            operation: 'handoff',
            effect: 'rejected',
            sessionId: 'session-1',
            code: 'workspace_unavailable',
            kind: 'conflict',
            message: '',
          },
        },
      }),
    ).toThrow(new Error('workspace_unavailable (conflict): handoff was rejected.'))
  })
})
