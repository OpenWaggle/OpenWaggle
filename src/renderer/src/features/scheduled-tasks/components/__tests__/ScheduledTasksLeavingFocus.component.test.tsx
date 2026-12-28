import type {
  ScheduledTask,
  ScheduledTasksCommand,
  ScheduledTasksOutcome,
} from '@shared/types/scheduled-task'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import {
  heartbeatSettings,
  heartbeatTask,
  scheduledTask,
} from '@/test-utils/scheduled-task-fixtures'

/** A fake Session Host that keeps the tasks; `refuse` makes it refuse every change. */
const host = vi.hoisted(() => ({ tasks: new Array<ScheduledTask>(), refuse: false }))

async function answer(command: ScheduledTasksCommand) {
  if (command.operation === 'list') {
    return { effect: 'listed', tasks: [...host.tasks] } satisfies ScheduledTasksOutcome
  }
  if (command.operation === 'runs') {
    return { effect: 'runs-listed', runs: [] } satisfies ScheduledTasksOutcome
  }
  if (command.operation === 'update' || command.operation === 'delete') {
    if (host.refuse) {
      return {
        effect: 'rejected',
        code: 'scheduler_unavailable',
        kind: 'conflict',
        message: 'The Session Host is not running.',
      } satisfies ScheduledTasksOutcome
    }
    if (command.operation === 'delete') {
      host.tasks = host.tasks.filter((task) => task.id !== command.taskId)
      return { effect: 'deleted', taskId: command.taskId } satisfies ScheduledTasksOutcome
    }
    host.tasks = host.tasks.map((task) =>
      task.id === command.taskId ? { ...task, enabled: command.patch.enabled ?? true } : task,
    )
    const updated = host.tasks.find((task) => task.id === command.taskId) ?? scheduledTask()
    return { effect: 'updated', task: updated } satisfies ScheduledTasksOutcome
  }
  const task = host.tasks.find(
    (candidate) => 'taskId' in command && candidate.id === command.taskId,
  )
  return { effect: 'read', task: task ?? scheduledTask(), runs: [] } satisfies ScheduledTasksOutcome
}

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/shared/lib/ipc', () => ({
  api: {
    executeScheduledTasks: answer,
    getBackgroundStart: async () => ({ supported: false, enabled: false }),
    setBackgroundStart: async () => ({ supported: false, enabled: false }),
    listAgentDefinitionDisplay: async () => [],
  },
}))

import { useScheduledTasksNavigationStore } from '../../state/scheduled-tasks-navigation-store'
import { ScheduledTasksPage } from '../ScheduledTasksPage'
import { ScheduledTasksPanel } from '../ScheduledTasksPanel'

const TRIAGE = scheduledTask({ timeZone: 'UTC' })
const REVIEW = scheduledTask({ id: 'task-2', name: 'Evening review', timeZone: 'UTC' })

/** A row's own button, which opens the task. */
const openButton = (name: string) =>
  screen
    .getByRole('switch', { name: `${name} enabled` })
    .closest('li')
    ?.querySelector('button')

/** The list's task names in the order they show. */
const listed = () =>
  [...document.querySelectorAll('[data-qa="scheduled-task-row"] button span span:first-child')].map(
    (name) => name.textContent,
  )

/** Deletes the open task from its detail, confirming from the keyboard. */
async function deleteFromDetail(name: string) {
  fireEvent.click(await screen.findByRole('button', { name: `Delete ${name}` }))
  const confirm = screen.getByRole('button', { name: 'Delete' })
  confirm.focus()
  fireEvent.click(confirm)
}

beforeEach(() => {
  host.tasks = [TRIAGE, REVIEW]
  host.refuse = false
  useScheduledTasksNavigationStore.setState({ page: { kind: 'list' }, panel: { kind: 'list' } })
})

describe('Scheduled tasks page: focus when a task deleted from its detail leaves', () => {
  it('moves to the next task in the list, and stays there when the Host refuses', async () => {
    host.refuse = true
    renderWithQueryClient(<ScheduledTasksPage />)
    await vi.waitFor(() => expect(listed()).toHaveLength(2))
    const [first, second] = listed()
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${first ?? ''}`, 'u') }))

    await deleteFromDetail(first ?? '')

    expect(listed()).toEqual([second])
    expect(document.activeElement).toBe(openButton(second ?? ''))
    await vi.waitFor(() => expect(listed()).toHaveLength(2))
    expect(document.activeElement).toBe(openButton(second ?? ''))
  })

  it('moves from the last task to the one before it', async () => {
    renderWithQueryClient(<ScheduledTasksPage />)
    await vi.waitFor(() => expect(listed()).toHaveLength(2))
    const [first, second] = listed()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${second ?? ''}`, 'u') }))

    await deleteFromDetail(second ?? '')

    expect(document.activeElement).toBe(openButton(first ?? ''))
  })

  it('goes to the page’s heading when no task is left', async () => {
    host.tasks = [TRIAGE]
    renderWithQueryClient(<ScheduledTasksPage />)
    fireEvent.click(await screen.findByRole('button', { name: /^Morning triage/u }))

    await deleteFromDetail('Morning triage')

    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Scheduled tasks' }))
  })
})

describe('Scheduled panel: focus when a task deleted from its detail leaves', () => {
  it('goes to the list the detail goes back to', async () => {
    useScheduledTasksNavigationStore.setState({ panel: { kind: 'task', taskId: TRIAGE.id } })
    renderWithQueryClient(
      <ScheduledTasksPanel sessionId="session-1" projectPath="/projects/alpha" />,
    )

    await deleteFromDetail('Morning triage')

    await vi.waitFor(() => expect(listed()).toEqual(['Evening review']))
    expect(document.activeElement).toBe(document.querySelector('[data-scheduled-tasks-list]'))
  })
})

describe('the auto-pause notice: focus when its Resume leaves with it', () => {
  it('goes to the task’s switch, which shows it on', async () => {
    const paused = heartbeatTask({
      enabled: false,
      heartbeat: heartbeatSettings({
        autoPause: { reason: 'idle', message: 'auto-paused: 3 idle runs', since: 5 },
      }),
    })
    host.tasks = [paused]
    useScheduledTasksNavigationStore.setState({ panel: { kind: 'task', taskId: paused.id } })
    renderWithQueryClient(
      <ScheduledTasksPanel sessionId="session-1" projectPath="/projects/alpha" />,
    )
    const notice = await screen.findByRole('region', { name: 'Auto-paused' })
    const resume = within(notice).getByRole('button', { name: 'Resume' })

    resume.focus()
    fireEvent.click(resume)

    expect(screen.queryByRole('region', { name: 'Auto-paused' })).toBeNull()
    const enabled = screen.getByRole('switch', { name: 'Task enabled' })
    expect(enabled).toBeChecked()
    expect(document.activeElement).toBe(enabled)
  })
})
