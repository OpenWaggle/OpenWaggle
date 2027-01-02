import type { ScheduledTasksCommand, ScheduledTasksOutcome } from '@shared/types/scheduled-task'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { scheduledTask, scheduledTaskRun } from '@/test-utils/scheduled-task-fixtures'

const mocks = vi.hoisted(() => ({
  execute: vi.fn<(command: ScheduledTasksCommand) => Promise<ScheduledTasksOutcome>>(),
  openSession: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: { executeScheduledTasks: mocks.execute } }))
vi.mock('../../hooks/useOpenScheduledSession', () => ({
  useOpenScheduledSession: () => mocks.openSession,
}))

import { ScheduledTaskDetail } from '../ScheduledTaskDetail'

const TASK = scheduledTask({
  timeZone: 'UTC',
  lastRun: scheduledTaskRun({ id: 'run-3', trigger: 'run-now' }),
})
const RUNS = [
  scheduledTaskRun({ id: 'run-3', trigger: 'run-now', sessionId: 'session-launched' }),
  scheduledTaskRun({
    id: 'run-2',
    trigger: 'catch-up',
    missedCount: 3,
    status: 'skipped',
    reason: 'session-busy',
  }),
]

function renderDetail() {
  const onDeleted = vi.fn()
  renderWithQueryClient(
    <ScheduledTaskDetail taskId={TASK.id} layout="wide" onEdit={vi.fn()} onDeleted={onDeleted} />,
  )
  return { onDeleted }
}

describe('Scheduled task detail', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.execute.mockImplementation(async (command) => {
      if (command.operation === 'read') return { effect: 'read', task: TASK, runs: RUNS }
      if (command.operation === 'runs') return { effect: 'runs-listed', runs: RUNS }
      if (command.operation === 'run-now') return { effect: 'run-requested', task: TASK }
      if (command.operation === 'update') {
        return {
          effect: 'updated',
          task: { ...TASK, enabled: command.patch.enabled ?? TASK.enabled },
        }
      }
      if (command.operation === 'delete') return { effect: 'deleted', taskId: command.taskId }
      return { effect: 'listed', tasks: [TASK] }
    })
  })

  it('lists each run with its trigger, why it was skipped, and the Session it started', async () => {
    renderDetail()

    const history = await screen.findByRole('region', { name: 'Run history' })
    fireEvent.click(await within(history).findByRole('button', { name: /^History/ }))
    expect(await within(history).findByText(/Catch-up \(3 missed\)/)).toBeInTheDocument()
    expect(within(history).getByText(/Run now/)).toBeInTheDocument()
    expect(within(history).getByText('Skipped')).toBeInTheDocument()
    fireEvent.click(within(history).getByRole('button', { name: 'Open Session' }))
    expect(mocks.openSession).toHaveBeenCalledWith('session-launched')
  })

  it('shows the last run’s trigger, and the next run to the second with its offset and jitter', async () => {
    renderDetail()

    const lastRun = (await screen.findByText('Last run')).nextElementSibling
    expect(lastRun?.textContent).toMatch(/^Last run Started · Run now · .*9:01:30.*GMT/)
    const when = screen.getByText('When').nextElementSibling
    expect(when?.textContent).toMatch(/\(.*9:00:00.*GMT(\+0)? ± up to 5 min\)/)
  })

  it('names the enable switch after what its checked state means', async () => {
    renderDetail()

    const toggle = await screen.findByRole('switch', { name: 'Task enabled' })
    expect(toggle).toBeChecked()
    expect(screen.queryByRole('switch', { name: /Pause|Resume/ })).toBeNull()
  })

  it('runs, pauses and deletes the task from its header', async () => {
    const { onDeleted } = renderDetail()

    fireEvent.click(await screen.findByRole('button', { name: 'Run now' }))
    await vi.waitFor(() =>
      expect(mocks.execute).toHaveBeenCalledWith(
        { operation: 'run-now', taskId: TASK.id },
        undefined,
      ),
    )

    fireEvent.click(screen.getByRole('switch', { name: 'Task enabled' }))
    await vi.waitFor(() =>
      expect(mocks.execute).toHaveBeenCalledWith(
        { operation: 'update', taskId: TASK.id, patch: { enabled: false } },
        undefined,
      ),
    )

    fireEvent.click(screen.getByRole('button', { name: `Delete ${TASK.name}` }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await vi.waitFor(() => expect(onDeleted).toHaveBeenCalled())
  })
  it('starts its delete confirmation on Cancel, which hands focus back to Delete', async () => {
    renderDetail()

    fireEvent.click(await screen.findByRole('button', { name: `Delete ${TASK.name}` }))
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: `Delete ${TASK.name}` })).toHaveFocus()
    expect(mocks.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'delete' }),
      undefined,
    )
  })

  it('closes its delete confirmation on Escape, as Cancel does, and keeps the key to itself', async () => {
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    onTestFinished(() => window.removeEventListener('keydown', behind))
    renderDetail()

    fireEvent.click(await screen.findByRole('button', { name: `Delete ${TASK.name}` }))
    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' })

    expect(screen.queryByText('Delete this task?')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: `Delete ${TASK.name}` })).toHaveFocus()
    expect(mocks.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'delete' }),
      undefined,
    )
    expect(behind).not.toHaveBeenCalled()
  })
})
