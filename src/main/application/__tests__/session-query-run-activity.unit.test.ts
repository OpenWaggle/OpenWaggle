import type { SessionQueryResponse } from '@shared/types/session-query'
import type { AgentTransportEvent } from '@shared/types/stream'
import { afterEach, describe, expect, it } from 'vitest'
import { requestedWaggleRunId } from '../../domain/session-control/root-session-project-reach'
import { runActivityOf, trackRunActivity } from '../agent-run/run-activity'
import { withLiveRunActivity } from '../session-query-run-activity'

const disposers: (() => void)[] = []

function tracked(runId: string, times: number[]) {
  const clock = () => times.shift() ?? 0
  const tracker = trackRunActivity(runId, clock)
  disposers.push(tracker.dispose)
  return tracker
}

const assistantEnd = {
  type: 'message_end',
  messageId: 'm1',
  role: 'assistant',
  timestamp: 0,
} satisfies AgentTransportEvent

function toolStart(toolCallId: string, toolName: string, parentToolCallId?: string) {
  const start: AgentTransportEvent = {
    type: 'tool_execution_start',
    toolCallId,
    toolName,
    args: {},
    timestamp: 0,
    ...(parentToolCallId === undefined ? {} : { parentToolCallId }),
  }
  return start
}

function toolEnd(toolCallId: string, toolName: string, parentToolCallId?: string) {
  const end: AgentTransportEvent = {
    type: 'tool_execution_end',
    toolCallId,
    toolName,
    result: null,
    isError: false,
    timestamp: 0,
    ...(parentToolCallId === undefined ? {} : { parentToolCallId }),
  }
  return end
}

function response(outcome: SessionQueryResponse['outcome']) {
  const value: SessionQueryResponse = { contractVersion: 2, requestId: 'query', outcome }
  return value
}

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
})

describe('run activity', () => {
  it('counts finished responses and top-level tool calls, and names the running tool', () => {
    const run = tracked('run-1', [100, 110, 120, 130, 140, 150])
    run.observe(assistantEnd)
    run.observe(toolStart('t1', 'bash'))
    // A tool's own nested call is not progress of its own.
    run.observe(toolStart('t2', 'read', 't1'))
    run.observe(toolEnd('t2', 'read', 't1'))

    expect(runActivityOf('run-1')).toEqual({
      lastActivityAt: 140,
      assistantMessages: 1,
      toolCalls: 0,
      runningTool: { name: 'bash', startedAt: 120 },
    })

    run.observe(toolEnd('t1', 'bash'))
    expect(runActivityOf('run-1')).toEqual({
      lastActivityAt: 150,
      assistantMessages: 1,
      toolCalls: 1,
    })
  })

  // Review of #670: an agent-requested Waggle runs under a derived id with no session_runs row.
  it('records a requested Waggle under the classic Run it continues', () => {
    const waggle = tracked(requestedWaggleRunId('run-classic'), [10, 20])
    waggle.observe(assistantEnd)

    expect(runActivityOf('run-classic')).toEqual({
      lastActivityAt: 20,
      assistantMessages: 1,
      toolCalls: 0,
    })
  })

  it('forgets a Run once it settles', () => {
    tracked('run-2', [1]).dispose()
    expect(runActivityOf('run-2')).toBeUndefined()
  })
})

describe('withLiveRunActivity', () => {
  // #667: an active Run read as nodeCount 0 and updatedAt = createdAt however long it worked.
  it('adds live progress to an active turn and leaves settled turns as stored', () => {
    tracked('active', [500])
    tracked('settled', [600])
    const result = withLiveRunActivity(
      response({
        operation: 'turns',
        sessionId: 'worker',
        turns: [
          { runId: 'active', status: 'active', createdAt: 1, updatedAt: 2, nodeCount: 0 },
          { runId: 'settled', status: 'completed', createdAt: 0, updatedAt: 1, nodeCount: 4 },
        ],
      }),
    )

    expect(result.outcome).toEqual({
      operation: 'turns',
      sessionId: 'worker',
      turns: [
        {
          runId: 'active',
          status: 'active',
          createdAt: 1,
          updatedAt: 2,
          nodeCount: 0,
          activity: { lastActivityAt: 500, assistantMessages: 0, toolCalls: 0 },
        },
        { runId: 'settled', status: 'completed', createdAt: 0, updatedAt: 1, nodeCount: 4 },
      ],
    })
  })

  it('adds the active Run progress to status and read', () => {
    tracked('active', [700, 700])
    const status = withLiveRunActivity(
      response({
        operation: 'status',
        sessionId: 'worker',
        stateRevision: 1,
        queueState: 'running',
        queueRevision: 1,
        activeRunId: 'active',
        activeRunStatus: 'active',
        pendingFollowUpCount: 0,
      }),
    )
    const read = withLiveRunActivity(
      response({
        operation: 'read',
        session: {
          sessionId: 'worker',
          title: 'Worker',
          projectPath: null,
          archived: false,
          createdAt: 0,
          updatedAt: 0,
          lineageRole: 'worker',
          directWorkerCount: 0,
        },
        workspace: {
          workspaceId: 'w',
          kind: 'local',
          workingPath: '/repo',
          lifecycleState: 'ready',
        },
        runtime: { stateRevision: 1, activeRunId: 'active', activeRunStatus: 'active' },
        queue: { state: 'running', revision: 1, pendingCount: 0 },
      }),
    )

    expect(status.outcome).toMatchObject({ activeRunActivity: { lastActivityAt: 700 } })
    expect(read.outcome).toMatchObject({ runtime: { activeRunActivity: { lastActivityAt: 700 } } })
  })

  it('leaves an idle status as it is', () => {
    const idle = response({
      operation: 'status',
      sessionId: 'worker',
      stateRevision: 1,
      queueState: 'running',
      queueRevision: 1,
      activeRunId: null,
      pendingFollowUpCount: 0,
    })
    expect(withLiveRunActivity(idle)).toBe(idle)
  })
})
