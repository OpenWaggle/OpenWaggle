import { describe, expect, it } from 'vitest'
import { parseMcpCliArguments } from '../mcp-cli-arguments'
import { buildSessionsCliPayload } from '../sessions-cli'
import { validateSessionsCliOptions } from '../sessions-cli-option-contract'

function command(arguments_: readonly string[]) {
  const parsed = parseMcpCliArguments(arguments_)
  return {
    name: parsed.positionals[0] ?? '',
    arguments: { ...parsed, positionals: parsed.positionals.slice(1) },
  }
}

describe('Hive CLI command contract', () => {
  it('keeps follow-up and Steering as explicit different operations', () => {
    const followUp = command(['follow-up', 'session-1', '--text', 'Do this'])
    const steer = command([
      'steer',
      'session-1',
      '--text',
      'Change direction',
      '--expected-run',
      'run-1',
    ])

    expect(buildSessionsCliPayload(followUp.name, followUp.arguments)).toMatchObject({
      contract: 'session-control-v2',
      request: {
        command: {
          operation: 'follow-up',
          sessionId: 'session-1',
          input: { text: 'Do this' },
        },
      },
    })
    expect(buildSessionsCliPayload(steer.name, steer.arguments)).toMatchObject({
      contract: 'session-control-v2',
      request: {
        command: {
          operation: 'steer',
          sessionId: 'session-1',
          expectedRunId: 'run-1',
          input: { text: 'Change direction' },
        },
      },
    })
  })

  it.each([
    ['follow-up', 'session-1', '--text', 'Later'],
    ['steer', 'session-1', '--text', 'Now', '--expected-run', 'run-1'],
    ['replace', 'session-1', '--text', 'Again', '--expected-run', 'run-1'],
  ])('refuses Session settings on %s, which acts on an active Run', (...base) => {
    const model = command([...base, '--model', 'openai/gpt-5.4'])
    const thinking = command([...base, '--thinking', 'high'])
    const yolo = command([...base, '--yolo'])
    expect(() => buildSessionsCliPayload(model.name, model.arguments)).toThrow(
      'model_requires_idle_session',
    )
    expect(() => buildSessionsCliPayload(thinking.name, thinking.arguments)).toThrow(
      'thinking_level_requires_idle_session',
    )
    expect(() => buildSessionsCliPayload(yolo.name, yolo.arguments)).toThrow(
      'run_authorization_override_requires_idle_session',
    )
  })

  it('builds a Worker spawn with explicit parent Run and Workspace placement', () => {
    const spawn = command([
      'spawn',
      'session-parent',
      '--text',
      'Review security',
      '--expected-run',
      'run-parent',
      '--workspace',
      'new-worktree',
      '--agent',
      'security-reviewer',
      '--deliverable',
      'Review notes',
      '--accept',
      'No critical findings',
    ])

    expect(buildSessionsCliPayload(spawn.name, spawn.arguments)).toMatchObject({
      contract: 'session-lifecycle-v2',
      request: {
        command: {
          operation: 'spawn',
          parentSessionId: 'session-parent',
          expectedParentRunId: 'run-parent',
          workspace: { mode: 'new-worktree' },
          specialization: { agentDefinitionName: 'security-reviewer' },
          delegation: {
            objective: 'Review security',
            deliverables: ['Review notes'],
            acceptanceCriteria: ['No critical findings'],
          },
        },
      },
    })
  })

  it('passes --title to a spawned Worker', () => {
    const spawn = command([
      'spawn',
      'session-parent',
      '--text',
      'Review',
      '--expected-run',
      'run-parent',
      '--title',
      'Review PR',
    ])

    expect(() => validateSessionsCliOptions(spawn.name, spawn.arguments)).not.toThrow()
    expect(buildSessionsCliPayload(spawn.name, spawn.arguments)).toMatchObject({
      request: { command: { operation: 'spawn', title: 'Review PR' } },
    })
  })

  it('carries the Session model and thinking and a Run authorization override on a message or start', () => {
    const message = command([
      'message',
      'session-1',
      '--text',
      'Continue',
      '--yolo',
      '--thinking',
      'high',
    ])
    const start = command([
      'start',
      'session-1',
      '--text',
      'Continue safely',
      '--model',
      'openai/gpt-5.4',
      '--authorization',
      'ask-for-approval',
    ])

    // The Host refuses them if the message would be queued instead of starting a Run.
    expect(buildSessionsCliPayload(message.name, message.arguments)).toMatchObject({
      request: {
        command: {
          operation: 'message',
          runAuthorizationOverride: 'yolo',
          input: { text: 'Continue', thinkingLevel: 'high' },
        },
      },
    })
    expect(buildSessionsCliPayload(start.name, start.arguments)).toMatchObject({
      request: {
        command: {
          runAuthorizationOverride: 'ask-for-approval',
          input: { text: 'Continue safely', modelId: 'openai/gpt-5.4' },
        },
      },
    })
  })

  it('builds an explicit upstream report without creating or steering a Run', () => {
    const report = command([
      'report',
      'session-worker',
      '--text',
      'Ready for review',
      '--upstream',
      '--source-run',
      'run-worker',
      '--request-reply',
    ])

    expect(buildSessionsCliPayload(report.name, report.arguments)).toMatchObject({
      contract: 'session-control-v2',
      request: {
        command: {
          operation: 'report',
          sessionId: 'session-worker',
          sourceRunId: 'run-worker',
          target: { type: 'upstream' },
          input: { text: 'Ready for review', requestReply: true },
        },
      },
    })
  })

  it('builds an explicit all-descendants interruption without targeting the parent Run', () => {
    const stopAll = command(['interrupt-descendants', 'session-queen'])

    expect(buildSessionsCliPayload(stopAll.name, stopAll.arguments)).toMatchObject({
      contract: 'session-control-v2',
      request: {
        command: { operation: 'interrupt-descendants', sessionId: 'session-queen' },
      },
    })
  })

  it('builds explicit Delegation submission and acceptance operations', () => {
    const submit = command([
      'delegation-submit',
      'worker',
      'delegation-1',
      'Implementation',
      'ready',
      '--evidence-command',
      'Tests passed',
    ])
    const accept = command([
      'delegation-accept',
      'parent',
      'delegation-1',
      '1',
      'Reviewed',
      'and',
      'accepted',
    ])

    expect(buildSessionsCliPayload(submit.name, submit.arguments)).toMatchObject({
      request: {
        command: {
          operation: 'delegation-submit',
          sessionId: 'worker',
          delegationId: 'delegation-1',
          summary: 'Implementation ready',
          evidence: [{ kind: 'observed-command' }],
        },
      },
    })
    expect(buildSessionsCliPayload(accept.name, accept.arguments)).toMatchObject({
      request: {
        command: {
          operation: 'delegation-accept',
          sessionId: 'parent',
          delegationId: 'delegation-1',
          submissionRevision: 1,
          note: 'Reviewed and accepted',
        },
      },
    })
  })

  it('builds paginated discovery and explicit full-transcript queries', () => {
    const list = command(['list', '--project', '/project', '--limit', '25', '--archived'])
    const search = command([
      'search',
      'socket',
      'ownership',
      '--full-transcript',
      '--include-archived',
      '--mode',
      'semantic',
      '--require-fresh',
      '--timeout-ms',
      '2500',
    ])

    expect(buildSessionsCliPayload(list.name, list.arguments)).toMatchObject({
      contract: 'session-query-v2',
      request: {
        query: {
          operation: 'list',
          projectPath: '/project',
          limit: 25,
          archived: true,
        },
      },
    })
    expect(buildSessionsCliPayload(search.name, search.arguments)).toMatchObject({
      contract: 'session-query-v2',
      request: {
        query: {
          operation: 'search',
          query: 'socket ownership',
          searchScope: 'full-transcript',
          includeArchived: true,
          mode: 'semantic',
          requireFresh: true,
          waitTimeoutMs: 2500,
        },
      },
    })
  })
})
