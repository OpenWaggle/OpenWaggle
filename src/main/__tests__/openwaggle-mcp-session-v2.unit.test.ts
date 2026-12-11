import { describe, expect, it } from 'vitest'
import {
  assertMcpOriginProvenance,
  assertSuccessfulMcpSessionResult,
  buildMcpSessionPayloadV2,
} from '../openwaggle-mcp-session-tool-v2'
import { SESSION_V2_OPERATIONS } from './openwaggle-mcp-session-v2-test-operations'
import { acceptsSessionInput } from './openwaggle-mcp-session-input.test-support'

describe('OpenWaggle MCP Session Control v2 adapter', () => {
  it('surfaces canonical query and mutation failures as MCP errors', () => {
    expect(() =>
      assertSuccessfulMcpSessionResult({
        contract: 'session-query-v2',
        response: {
          contractVersion: 2,
          requestId: 'missing',
          outcome: {
            operation: 'read',
            error: { code: 'session_not_found', kind: 'not_found', message: 'Session not found.' },
          },
        },
      }),
    ).toThrow('session_not_found (not_found): Session not found.')
    expect(() =>
      assertSuccessfulMcpSessionResult({
        contract: 'session-control-v2',
        response: {
          contractVersion: 2,
          requestId: 'stale',
          idempotencyKey: 'stale',
          replayed: false,
          outcome: {
            operation: 'steer',
            effect: 'rejected',
            sessionId: 'session-1',
            code: 'run_changed',
            kind: 'conflict',
          },
        },
      }),
    ).toThrow('run_changed (conflict): steer was rejected.')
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

  it('exposes the canonical lifecycle, control, query, queue, and wait vocabulary', () => {
    for (const operation of SESSION_V2_OPERATIONS) {
      expect(acceptsSessionInput({ operation })).toBe(true)
    }
  })

  it('rejects unknown public input fields at every owned object boundary', () => {
    expect(
      acceptsSessionInput({
        operation: 'search',
        message: 'migration',
        fullTranscrip: true,
      }),
    ).toBe(false)
    expect(
      acceptsSessionInput({
        operation: 'request-respond',
        sessionId: 'session-1',
        runId: 'run-1',
        interactionId: 'interaction-1',
        interactionResponse: { kind: 'input', value: 'answer', typo: true },
      }),
    ).toBe(false)
    expect(
      acceptsSessionInput({
        operation: 'delegation-submit',
        sessionId: 'worker',
        delegationId: 'delegation-1',
        summary: 'Done',
        evidence: [{ kind: 'observed-command', summary: 'Tests passed', typo: true }],
      }),
    ).toBe(false)
    expect(
      acceptsSessionInput({
        operation: 'delegation-claim',
        sessionId: 'worker',
        delegationId: 'delegation-1',
        reason: 'Need the file',
        claims: [
          {
            access: 'read',
            target: { type: 'workspace-file', path: 'README.md', typo: true },
          },
        ],
      }),
    ).toBe(false)
  })

  it('maps Delegation discovery and exact contract reads', () => {
    expect(
      buildMcpSessionPayloadV2({
        operation: 'delegations-list',
        parentSessionId: 'queen',
        states: ['ready_for_review'],
        catalogScope: 'all',
      }),
    ).toMatchObject({
      request: {
        query: {
          operation: 'delegations-list',
          parentSessionId: 'queen',
          states: ['ready_for_review'],
        },
      },
    })
    expect(
      buildMcpSessionPayloadV2({ operation: 'delegations-read', delegationId: 'delegation-1' }),
    ).toMatchObject({
      request: { query: { operation: 'delegations-read', delegationId: 'delegation-1' } },
    })
  })

  it.each([
    { operation: 'list' as const },
    { operation: 'search' as const, message: 'release' },
    { operation: 'delegations-list' as const },
    { operation: 'delegations-conflicts' as const },
  ])('defaults $operation to the caller grant scope, not the MCP process cwd', (input) => {
    const payload = buildMcpSessionPayloadV2(input)
    expect(payload).toMatchObject({ request: { query: { operation: input.operation } } })
    expect(payload.request).toHaveProperty('query')
    if ('query' in payload.request) {
      expect(payload.request.query).not.toHaveProperty('workingPath')
      expect(payload.request.query).not.toHaveProperty('projectPath')
    }
  })

  it('preserves explicit MCP discovery scopes', () => {
    const project = buildMcpSessionPayloadV2({
      operation: 'list',
      projectPath: '/repo',
    })
    const current = buildMcpSessionPayloadV2({
      operation: 'list',
      catalogScope: 'current',
    })
    const all = buildMcpSessionPayloadV2({ operation: 'list', catalogScope: 'all' })

    expect(project).toMatchObject({ request: { query: { projectPath: '/repo' } } })
    expect(current).toMatchObject({ request: { query: { workingPath: process.cwd() } } })
    expect(all.request).toHaveProperty('query')
    if ('query' in all.request) {
      expect(all.request.query).not.toHaveProperty('workingPath')
      expect(all.request.query).not.toHaveProperty('projectPath')
    }
  })

  it('maps explicit semantic discovery readiness requirements', () => {
    expect(
      buildMcpSessionPayloadV2({
        operation: 'search',
        message: 'database cutover recovery',
        searchMode: 'semantic',
        requireFresh: true,
        timeoutMs: 2500,
        catalogScope: 'all',
      }),
    ).toMatchObject({
      request: {
        query: {
          operation: 'search',
          query: 'database cutover recovery',
          mode: 'semantic',
          requireFresh: true,
          waitTimeoutMs: 2500,
        },
      },
    })
  })

  it('maps report delivery and correlated reply waits without broadening the target scope', () => {
    expect(
      buildMcpSessionPayloadV2({
        operation: 'wait',
        sessionId: 'worker',
        condition: 'report-delivered',
        reportId: 'report-1',
        timeoutMs: 30_000,
      }),
    ).toMatchObject({
      request: {
        query: {
          operation: 'wait',
          targets: [{ sessionId: 'worker', condition: 'report-delivered', reportId: 'report-1' }],
        },
      },
    })
    expect(
      buildMcpSessionPayloadV2({
        operation: 'wait',
        sessionId: 'parent',
        condition: 'correlated-reply',
        correlationId: 'correlation-1',
        timeoutMs: 30_000,
      }),
    ).toMatchObject({
      request: {
        query: {
          targets: [
            {
              sessionId: 'parent',
              condition: 'correlated-reply',
              correlationId: 'correlation-1',
            },
          ],
        },
      },
    })
  })

  it('maps paginated durable Run discovery separately from transcript items', () => {
    expect(
      buildMcpSessionPayloadV2({
        operation: 'turns',
        sessionId: 'worker',
        limit: 25,
        cursor: 'next-run',
      }),
    ).toMatchObject({
      request: {
        query: {
          operation: 'turns',
          sessionId: 'worker',
          limit: 25,
          cursor: 'next-run',
        },
      },
    })
  })

  it.each(['create', 'launch', 'fork', 'handoff'] as const)(
    'maps startFromOrigin for %s new Worktrees',
    (operation) => {
      const common = { workspace: 'new-worktree' as const, startFromOrigin: true }
      const input =
        operation === 'create'
          ? { operation, projectPath: '/repo', ...common }
          : operation === 'launch'
            ? { operation, projectPath: '/repo', objective: 'Work', ...common }
            : { operation, sessionId: 'session-1', ...common }
      expect(buildMcpSessionPayloadV2(input)).toMatchObject({
        request: { command: { workspace: { mode: 'new-worktree', startFromOrigin: true } } },
      })
    },
  )

  it('maps a peer report without creating or changing a Run', () => {
    expect(
      buildMcpSessionPayloadV2({
        operation: 'report',
        sessionId: 'worker',
        sourceRunId: 'run-worker',
        reportTarget: 'queen',
        message: 'The review is ready.',
        requestReply: true,
      }),
    ).toMatchObject({
      request: {
        command: {
          operation: 'report',
          sessionId: 'worker',
          sourceRunId: 'run-worker',
          target: { type: 'queen' },
          input: { text: 'The review is ready.', requestReply: true },
        },
      },
    })
  })

  it('binds report source provenance to the immutable MCP origin session', () => {
    const impersonated = buildMcpSessionPayloadV2({
      operation: 'report',
      sessionId: 'different-worker',
      reportTarget: 'queen',
      message: 'Pretend this came from a peer.',
    })
    expect(() =>
      assertMcpOriginProvenance({ originSessionId: 'origin-worker' }, impersonated),
    ).toThrow('report source must be the immutable --origin-session')

    const authentic = buildMcpSessionPayloadV2({
      operation: 'report',
      sessionId: 'origin-worker',
      reportTarget: 'queen',
      message: 'This came from the bound worker.',
    })
    expect(() =>
      assertMcpOriginProvenance({ originSessionId: 'origin-worker' }, authentic),
    ).not.toThrow()
  })
})
