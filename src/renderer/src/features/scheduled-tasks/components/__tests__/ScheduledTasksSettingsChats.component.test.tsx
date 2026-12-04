import type { ScheduledTasksCommand, ScheduledTasksOutcome } from '@shared/types/scheduled-task'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { heartbeatTask, scheduledTask } from '@/test-utils/scheduled-task-fixtures'

const mocks = vi.hoisted(() => ({
  execute: vi.fn<(command: ScheduledTasksCommand) => Promise<ScheduledTasksOutcome>>(),
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/shared/lib/ipc', () => ({
  api: {
    executeScheduledTasks: mocks.execute,
    getBackgroundStart: async () => ({ supported: false, enabled: false }),
    setBackgroundStart: async () => ({ supported: false, enabled: false }),
    listAgentDefinitionDisplay: async () => [],
  },
}))

import { useScheduledTasksNavigationStore } from '../../state/scheduled-tasks-navigation-store'
import { ScheduledTasksSettings } from '../ScheduledTasksSettings'

/** Settings › Scheduled tasks lists the tasks with no project apart (ADR 0075). */

const PROJECT = scheduledTask({ id: 'triage', name: 'Morning triage' })
const INTO_CHAT = heartbeatTask({
  id: 'parcel',
  name: 'Parcel check',
  projectPath: null,
  target: { kind: 'heartbeat', sessionId: 'chat-1' },
})
const NEW_CHAT = scheduledTask({
  id: 'brief',
  name: 'Morning brief',
  projectPath: null,
  target: { kind: 'launch', projectPath: null, archiveFinishedSessions: true },
})
const TASKS = [PROJECT, INTO_CHAT, NEW_CHAT]

describe('Settings › Scheduled tasks with Chats', () => {
  beforeEach(() => {
    mocks.execute.mockReset()
    mocks.execute.mockImplementation(async (command) => {
      if (command.operation === 'list') return { effect: 'listed', tasks: TASKS }
      if (command.operation === 'read') {
        return {
          effect: 'read',
          task: TASKS.find((task) => task.id === command.taskId) ?? PROJECT,
          runs: [],
        }
      }
      return { effect: 'runs-listed', runs: [] }
    })
    useScheduledTasksNavigationStore.setState({ settings: { kind: 'list' } })
  })

  it('says what the Scheduled panel shows in a project Session and in a chat', async () => {
    renderWithQueryClient(<ScheduledTasksSettings />)

    expect(
      await screen.findByText(
        'Prompts the Session Host sends on a schedule, in every project and chat. In a project Session, the Scheduled panel shows that project’s tasks; in a chat, its Heartbeats and the tasks that start a new chat.',
      ),
    ).toBeInTheDocument()
  })

  it('groups the tasks with no project under Chats, and filters to them', async () => {
    renderWithQueryClient(<ScheduledTasksSettings />)

    const chats = await screen.findByRole('region', { name: 'Chats' })
    expect(within(chats).getByText('Parcel check')).toBeInTheDocument()
    expect(within(chats).getByText('Morning brief')).toBeInTheDocument()
    expect(within(chats).queryByText('Morning triage')).toBeNull()

    fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), {
      target: { value: 'chats' },
    })
    expect(screen.queryByText('Morning triage')).toBeNull()
    expect(screen.getByText('Parcel check')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Morning brief/ }))
    expect(
      await screen.findByText(/A new chat, in a Chat folder of its own · archives finished runs/),
    ).toBeInTheDocument()
  })

  it('starts a new task under Chats as a new chat each time, or into a chosen Session', async () => {
    renderWithQueryClient(<ScheduledTasksSettings />)

    fireEvent.change(await screen.findByRole('combobox', { name: 'Project' }), {
      target: { value: 'chats' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'New task' }))
    const form = await screen.findByRole('form', { name: 'New Scheduled task' })
    expect(within(form).getByRole('radio', { name: 'New chat each time' })).toBeChecked()
    expect(within(form).queryByLabelText('Project')).toBeNull()

    fireEvent.click(within(form).getByRole('radio', { name: 'Into a Session' }))
    expect(within(form).getByLabelText('Session')).toBeInTheDocument()
  })
})
