import { describe, expect, it } from 'vitest'
import { heartbeatTask, scheduledTask } from '@/test-utils/scheduled-task-fixtures'
import { scheduledTaskPlaces, shownScheduledTasksView } from '../scheduled-tasks-view'

const TASKS = scheduledTaskPlaces([
  heartbeatTask(),
  scheduledTask({ id: 'beta', projectPath: '/projects/beta' }),
])
const ALPHA = { projectPath: '/projects/alpha', sessionId: 'session-1' }

describe('shown Scheduled tasks view', () => {
  it('keeps a task of the container’s project open', () => {
    const view = { kind: 'task', taskId: 'heartbeat-1' } as const
    expect(shownScheduledTasksView(view, TASKS, ALPHA)).toBe(view)
  })

  it('falls back to the list for a deleted task or another project’s task', () => {
    expect(shownScheduledTasksView({ kind: 'edit', taskId: 'gone' }, TASKS, ALPHA)).toEqual({
      kind: 'list',
    })
    expect(shownScheduledTasksView({ kind: 'task', taskId: 'beta' }, TASKS, ALPHA)).toEqual({
      kind: 'list',
    })
    expect(shownScheduledTasksView({ kind: 'task', taskId: 'beta' }, TASKS, null)).toEqual({
      kind: 'task',
      taskId: 'beta',
    })
  })

  it('drops a new task meant for another Session', () => {
    const view = { kind: 'new', defaults: { kind: 'heartbeat', sessionId: 'session-2' } } as const
    expect(shownScheduledTasksView(view, TASKS, ALPHA)).toEqual({ kind: 'list' })
    expect(shownScheduledTasksView(view, undefined, ALPHA)).toBe(view)
  })

  it('shows a Chat its own Heartbeats and the Launch schedules that start a new chat', () => {
    const places = scheduledTaskPlaces([
      heartbeatTask({
        id: 'into-chat',
        projectPath: null,
        target: { kind: 'heartbeat', sessionId: 'chat-1' },
      }),
      heartbeatTask({
        id: 'other-chat',
        projectPath: null,
        target: { kind: 'heartbeat', sessionId: 'chat-2' },
      }),
      scheduledTask({
        id: 'new-chat',
        projectPath: null,
        target: { kind: 'launch', projectPath: null, archiveFinishedSessions: false },
      }),
    ])
    const chat = { projectPath: null, sessionId: 'chat-1' }
    const shown = (taskId: string) =>
      shownScheduledTasksView({ kind: 'task', taskId }, places, chat)
    expect(shown('into-chat')).toEqual({ kind: 'task', taskId: 'into-chat' })
    expect(shown('new-chat')).toEqual({ kind: 'task', taskId: 'new-chat' })
    expect(shown('other-chat')).toEqual({ kind: 'list' })
    // The Chat moved to a project keeps its Heartbeat, created with no project.
    expect(
      shownScheduledTasksView({ kind: 'task', taskId: 'into-chat' }, places, {
        projectPath: '/projects/alpha',
        sessionId: 'chat-1',
      }),
    ).toEqual({ kind: 'task', taskId: 'into-chat' })
  })
})
