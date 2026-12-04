import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { describe, expect, it, vi } from 'vitest'
import type { SessionsToolParameters } from '../sessions-tool-parameters'
import { buildSessionsToolPayload } from '../sessions-tool-payload'
import { executeSessionsToolSchedule } from '../sessions-tool-schedule-payload'
import { result, task } from './sessions-tool-schedule.test-utils'

/** A Chat's Launch schedules start a new chat each run (ADR 0075, issue #577 slice 8). */

const source = { sessionId: 'session-self', runId: 'run-current', projectPath: '/repo' }

function scheduledCommand(input: SessionsToolParameters, from: object) {
  const payload = buildSessionsToolPayload(input, {
    sessionId: 'session-self',
    runId: 'run-current',
    ...from,
  })
  if (payload.contract !== 'scheduled-tasks-v1') {
    throw new Error('expected a Scheduled task payload')
  }
  return payload.request
}

describe('Hive tool Scheduled task payloads in a Chat', () => {
  it("starts a new chat each run from a Chat's Launch schedule that names no project", () => {
    const folder = '/home/me/.openwaggle/chats/2026-05-01-brief-1'
    const chat = { projectPath: folder, chat: true }
    const base = {
      action: 'schedule_create' as const,
      name: 'Morning brief',
      prompt: 'Summarize the news.',
      scheduleKind: 'launch' as const,
      schedule: { kind: 'daily' as const, at: '08:00' },
    }

    expect(scheduledCommand({ ...base, agent: 'briefer' }, chat).command).toMatchObject({
      operation: 'create',
      input: {
        target: {
          kind: 'launch',
          projectPath: null,
          agentDefinitionName: 'briefer',
          archiveFinishedSessions: false,
        },
      },
    })
    expect(() => scheduledCommand({ ...base, workspace: 'local' }, chat)).toThrow(
      'A new chat each run works in a Chat folder of its own, so it has no workspace. Leave workspace out, or name projectPath to start each run in that project.',
    )
    expect(() => scheduledCommand({ ...base, projectPath: `${folder}/` }, chat)).toThrow(
      "projectPath names this Chat's own folder, which is no project.",
    )
    expect(
      scheduledCommand({ ...base, projectPath: '/repo', workspace: 'local' }, chat).command,
    ).toMatchObject({
      input: { target: { kind: 'launch', projectPath: '/repo', workspace: 'local' } },
    })
  })

  it('keeps a new chat each run when an update changes other Launch fields', async () => {
    const newChat = {
      kind: 'launch' as const,
      projectPath: null,
      archiveFinishedSessions: false,
    }
    const sent: LocalSessionCommandPayload[] = []
    const execute = vi.fn(async (payload: LocalSessionCommandPayload) => {
      sent.push(payload)
      const read =
        payload.contract === 'scheduled-tasks-v1' && payload.request.command.operation === 'read'
      return result(
        read
          ? { effect: 'read', task: task({ kind: 'launch', target: newChat }), runs: [] }
          : { effect: 'updated', task: task({ kind: 'launch', target: newChat }) },
        read ? 'read' : 'update',
      )
    })

    await executeSessionsToolSchedule(
      { action: 'schedule_update', scheduleTaskId: 'task-1', archiveFinishedSessions: true },
      source,
      execute,
    )
    await expect(
      executeSessionsToolSchedule(
        { action: 'schedule_update', scheduleTaskId: 'task-1', workspace: 'local' },
        source,
        execute,
      ),
    ).rejects.toThrow('so it has no workspace')

    expect(sent[1]).toMatchObject({
      request: {
        command: {
          operation: 'update',
          patch: { target: { ...newChat, archiveFinishedSessions: true } },
        },
      },
    })
  })
})
