import type { ScheduledTask } from '@shared/types/scheduled-task'
import { describe, expect, it } from 'vitest'
import { parseMcpCliArguments } from '../mcp-cli-arguments'
import {
  exportedTasks,
  formatSchedulesCliResponse,
  scheduledTasksExport,
} from '../schedules-cli-output'
import { buildSchedulesCliCommands } from '../schedules-cli-payload'

/** `openwaggle schedules` and Launch schedules that start a new chat each run (ADR 0076). */

const parsed = (...values: string[]) => parseMcpCliArguments(values)

const newChatTask: ScheduledTask = {
  id: 'task-1',
  name: 'Morning brief',
  prompt: 'Summarize the news.',
  kind: 'launch',
  enabled: true,
  schedule: { kind: 'daily', at: '08:00' },
  timeZone: 'UTC',
  endsAt: null,
  maxRuns: null,
  target: { kind: 'launch', projectPath: null, archiveFinishedSessions: true },
  notificationPolicy: 'every-run',
  projectPath: null,
  creator: { kind: 'local-user', label: 'You' },
  attention: null,
  nextRunAt: null,
  nextNominalAt: null,
  waitingSince: null,
  runCount: 0,
  lastRun: null,
  heartbeat: null,
  recentSessionIds: [],
  createdAt: 0,
  updatedAt: 0,
}

describe('openwaggle schedules and a new chat each run', () => {
  it('creates a Launch schedule with no project from --new-chat', async () => {
    const [command] = await buildSchedulesCliCommands(
      'create',
      parsed(
        'launch',
        '--new-chat',
        '--archive-finished',
        '--name',
        'Morning brief',
        '--daily',
        '08:00',
        'Summarize',
        'the',
        'news.',
      ),
    )
    expect(command).toEqual({
      operation: 'create',
      input: {
        name: 'Morning brief',
        prompt: 'Summarize the news.',
        enabled: true,
        schedule: { kind: 'daily', at: '08:00' },
        target: { kind: 'launch', projectPath: null, archiveFinishedSessions: true },
      },
    })
  })

  it('refuses a workspace or a Heartbeat for a new chat each run', async () => {
    const refusal = async (...values: string[]) =>
      String(
        await buildSchedulesCliCommands(
          'create',
          parsed(...values, '--name', 'N', '--daily', '08:00', 'Go'),
        ).catch((error: unknown) => error),
      )
    expect(await refusal('launch', '--new-chat', '--workspace', 'local')).toContain(
      'A new chat each run works in a Chat folder of its own, so it has no --workspace.',
    )
    expect(await refusal('heartbeat', 'session-1', '--new-chat', '--stop-when', 'done')).toContain(
      '--new-chat applies only to a Launch schedule.',
    )
  })

  it('describes and exports it', () => {
    const shown = formatSchedulesCliResponse({
      contractVersion: 1,
      requestId: 'r',
      operation: 'read',
      outcome: { effect: 'read', task: newChatTask, runs: [] },
    })
    expect(shown).toContain('Launch schedule starting a new chat each run')
    expect(
      exportedTasks({
        contractVersion: 1,
        requestId: 'r',
        operation: 'list',
        outcome: { effect: 'listed', tasks: [newChatTask] },
      }),
    ).toMatchObject([{ target: { kind: 'launch', projectPath: null } }])
  })

  it('exports it as schemaVersion 2, which an older import refuses with a message to update', () => {
    const exported = scheduledTasksExport([
      {
        contractVersion: 1,
        requestId: 'r',
        operation: 'list',
        outcome: { effect: 'listed', tasks: [newChatTask] },
      },
    ])
    expect(exported).toMatchObject({ schemaVersion: 2, type: 'scheduled-tasks' })
  })
})
