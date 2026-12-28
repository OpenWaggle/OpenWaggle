import type {
  ScheduledTask,
  ScheduledTasksCommand,
  ScheduledTasksOutcome,
} from '@shared/types/scheduled-task'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { scheduledTask } from '@/test-utils/scheduled-task-fixtures'

/** A fake Session Host: it keeps the tasks, and each test holds or refuses what it answers. */
const host = vi.hoisted(() => {
  /** Awaited before a list read answers with the tasks as they were when the read began. */
  const listGate = () => Promise.resolve()
  /** Awaited before an update or delete; resolve with a message to refuse it. */
  const writeGate = (_taskId: string) => Promise.resolve<string | null>(null)
  return { tasks: new Array<ScheduledTask>(), listGate, writeGate }
})

const NEXT_RUN = Date.parse('2026-03-03T09:00:00Z')

const execute = vi.hoisted(() =>
  vi.fn<(command: ScheduledTasksCommand) => Promise<ScheduledTasksOutcome>>(),
)

async function write(command: Extract<ScheduledTasksCommand, { operation: 'update' | 'delete' }>) {
  const refusal = await host.writeGate(command.taskId)
  if (refusal !== null) {
    return {
      effect: 'rejected',
      code: 'scheduler_unavailable',
      kind: 'conflict',
      message: refusal,
    } satisfies ScheduledTasksOutcome
  }
  if (command.operation === 'delete') {
    host.tasks = host.tasks.filter((task) => task.id !== command.taskId)
    return { effect: 'deleted', taskId: command.taskId } satisfies ScheduledTasksOutcome
  }
  const enabled = command.patch.enabled ?? true
  host.tasks = host.tasks.map((task) =>
    task.id === command.taskId
      ? { ...task, enabled, nextRunAt: enabled ? NEXT_RUN : null, nextNominalAt: null }
      : task,
  )
  return {
    effect: 'updated',
    task: host.tasks.find((task) => task.id === command.taskId) ?? scheduledTask(),
  } satisfies ScheduledTasksOutcome
}

async function answer(command: ScheduledTasksCommand) {
  if (command.operation === 'list') {
    const tasks = [...host.tasks]
    await host.listGate()
    return { effect: 'listed', tasks } satisfies ScheduledTasksOutcome
  }
  if (command.operation === 'update' || command.operation === 'delete') return write(command)
  if (command.operation === 'runs') {
    return { effect: 'runs-listed', runs: [] } satisfies ScheduledTasksOutcome
  }
  const task = host.tasks.find(
    (candidate) => 'taskId' in command && candidate.id === command.taskId,
  )
  return { effect: 'read', task: task ?? scheduledTask(), runs: [] } satisfies ScheduledTasksOutcome
}

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/shared/lib/ipc', () => ({
  api: {
    executeScheduledTasks: execute,
    getBackgroundStart: async () => ({ supported: false, enabled: false }),
    setBackgroundStart: async () => ({ supported: false, enabled: false }),
    listAgentDefinitionDisplay: async () => [],
  },
}))

import { useUIStore } from '@/shell/ui-store'
import { scheduledTaskDeletions } from '../../state/scheduled-task-changes'
import { useScheduledTasksNavigationStore } from '../../state/scheduled-tasks-navigation-store'
import { ScheduledTasksPage } from '../ScheduledTasksPage'

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

const TRIAGE = scheduledTask({ timeZone: 'UTC' })
const REVIEW = scheduledTask({ id: 'task-2', name: 'Evening review', timeZone: 'UTC' })

function taskSwitch(name: string) {
  return screen.getByRole('switch', { name: `${name} enabled` })
}

function rowOf(name: string) {
  const row = taskSwitch(name).closest('li')
  if (!row) throw new Error(`No row for ${name}`)
  return row
}

describe('Scheduled tasks change at the click', () => {
  beforeEach(() => {
    host.tasks = [TRIAGE, REVIEW]
    host.listGate = () => Promise.resolve()
    host.writeGate = () => Promise.resolve(null)
    execute.mockImplementation(answer)
    useScheduledTasksNavigationStore.setState({ page: { kind: 'list' } })
    useUIStore.setState({ toastMessage: null, toastData: null })
  })

  it('pauses at the click, and a read from before the click does not bring it back', async () => {
    const { client } = renderWithQueryClient(<ScheduledTasksPage />)
    await vi.waitFor(() => expect(taskSwitch('Morning triage')).toBeChecked())

    // A poll begins before the click and answers after it, with the task still on.
    const staleRead = deferred<undefined>()
    host.listGate = () => staleRead.promise
    void client.refetchQueries()
    const write = deferred<string | null>()
    host.writeGate = () => write.promise

    fireEvent.click(taskSwitch('Morning triage'))
    expect(taskSwitch('Morning triage')).not.toBeChecked()
    expect(within(rowOf('Morning triage')).getByText(/· Paused$/)).toBeInTheDocument()

    staleRead.resolve(undefined)
    host.listGate = () => Promise.resolve()
    await vi.waitFor(() => expect(client.isFetching()).toBe(0))
    expect(taskSwitch('Morning triage')).not.toBeChecked()

    write.resolve(null)
    await vi.waitFor(() => expect(host.tasks[0]?.enabled).toBe(false))
    await vi.waitFor(() => expect(client.isFetching()).toBe(0))
    expect(taskSwitch('Morning triage')).not.toBeChecked()
  })

  it('resumes at the click without a next run until the Host computes it', async () => {
    host.tasks = [{ ...TRIAGE, enabled: false, nextRunAt: null, nextNominalAt: null }]
    renderWithQueryClient(<ScheduledTasksPage />)
    await vi.waitFor(() => expect(taskSwitch('Morning triage')).not.toBeChecked())
    const write = deferred<string | null>()
    host.writeGate = () => write.promise

    fireEvent.click(taskSwitch('Morning triage'))
    expect(taskSwitch('Morning triage')).toBeChecked()
    expect(within(rowOf('Morning triage')).getByText(/· Resuming$/)).toBeInTheDocument()

    write.resolve(null)
    expect(await within(rowOf('Morning triage')).findByText(/· Next /)).toBeInTheDocument()
    expect(taskSwitch('Morning triage')).toBeChecked()
  })

  it('puts back only the task the Host refused, with a toast', async () => {
    renderWithQueryClient(<ScheduledTasksPage />)
    await vi.waitFor(() => expect(taskSwitch('Morning triage')).toBeChecked())
    const refused = deferred<string | null>()
    const accepted = deferred<string | null>()
    host.writeGate = (taskId) => (taskId === TRIAGE.id ? refused.promise : accepted.promise)

    fireEvent.click(taskSwitch('Morning triage'))
    fireEvent.click(taskSwitch('Evening review'))
    expect(taskSwitch('Morning triage')).not.toBeChecked()
    expect(taskSwitch('Evening review')).not.toBeChecked()

    refused.resolve('The Session Host is not running.')
    await vi.waitFor(() => expect(taskSwitch('Morning triage')).toBeChecked())
    expect(taskSwitch('Evening review')).not.toBeChecked()
    expect(useUIStore.getState().toastData).toEqual({
      message: 'Could not pause the task: The Session Host is not running.',
      variant: 'error',
    })

    accepted.resolve(null)
    await vi.waitFor(() => expect(host.tasks[1]?.enabled).toBe(false))
    expect(taskSwitch('Evening review')).not.toBeChecked()
    expect(taskSwitch('Morning triage')).toBeChecked()
  })

  it('removes a task at its confirmation and keeps it gone once the Host deleted it', async () => {
    renderWithQueryClient(<ScheduledTasksPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Morning triage/ }))
    const write = deferred<string | null>()
    host.writeGate = () => write.promise

    fireEvent.click(await screen.findByRole('button', { name: 'Delete Morning triage' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.queryByRole('switch', { name: 'Morning triage enabled' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Morning triage' })).toBeNull()

    write.resolve(null)
    await vi.waitFor(() => expect(host.tasks).toEqual([REVIEW]))
    expect(screen.queryByRole('switch', { name: 'Morning triage enabled' })).toBeNull()
  })

  it('deletes a task only once the pause before it was answered', async () => {
    renderWithQueryClient(<ScheduledTasksPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Morning triage/ }))
    const paused = deferred<string | null>()
    host.writeGate = () => paused.promise
    execute.mockClear()
    const sent = () =>
      execute.mock.calls.map(([command]) => command.operation).filter((name) => name !== 'list')

    const remove = await screen.findByRole('button', { name: 'Delete Morning triage' })
    fireEvent.click(taskSwitch('Morning triage'))
    fireEvent.click(remove)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await act(async () => Promise.resolve())
    expect(sent()).toContain('update')
    expect(sent()).not.toContain('delete')

    paused.resolve(null)
    await vi.waitFor(() => expect(host.tasks).toEqual([REVIEW]))
    expect(useUIStore.getState().toastData).toBeNull()
  })

  it('brings a refused delete back with a toast, and the reader stays on the list', async () => {
    renderWithQueryClient(<ScheduledTasksPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Morning triage/ }))
    const write = deferred<string | null>()
    host.writeGate = () => write.promise

    fireEvent.click(await screen.findByRole('button', { name: 'Delete Morning triage' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.queryByRole('switch', { name: 'Morning triage enabled' })).toBeNull()

    write.resolve('The Session Host is not running.')
    expect(await screen.findByRole('switch', { name: 'Morning triage enabled' })).toBeChecked()
    expect(useUIStore.getState().toastData?.message).toBe(
      'Could not delete the task: The Session Host is not running.',
    )
    expect(useScheduledTasksNavigationStore.getState().page).toEqual({ kind: 'list' })
  })

  // Leaving an editor throws its draft away, so it closes only once the Host deleted the task.
  it('keeps an open editor of a task deleted elsewhere until the Host deleted it', async () => {
    useScheduledTasksNavigationStore.setState({ page: { kind: 'edit', taskId: TRIAGE.id } })
    renderWithQueryClient(<ScheduledTasksPage />)
    const editor = await screen.findByRole('form', { name: 'Edit Morning triage' })
    const write = deferred<string | null>()
    host.writeGate = () => write.promise

    let deleting: Promise<boolean> = Promise.resolve(false)
    act(() => {
      deleting = scheduledTaskDeletions.change(TRIAGE.id, true, {
        send: () => execute({ operation: 'delete', taskId: TRIAGE.id }),
        reread: () => Promise.resolve(),
        onFailure: () => undefined,
      })
    })
    expect(screen.queryByRole('switch', { name: 'Morning triage enabled' })).toBeNull()
    expect(editor).toBeInTheDocument()

    await act(async () => {
      write.resolve('The Session Host is not running.')
      await deleting
    })
    expect(screen.getByRole('form', { name: 'Edit Morning triage' })).toBe(editor)
  })
})
