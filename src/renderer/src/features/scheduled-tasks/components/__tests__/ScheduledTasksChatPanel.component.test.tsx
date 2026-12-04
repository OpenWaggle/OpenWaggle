import type { ScheduledTasksCommand, ScheduledTasksOutcome } from '@shared/types/scheduled-task'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { heartbeatTask, scheduledTask } from '@/test-utils/scheduled-task-fixtures'

const mocks = vi.hoisted(() => ({
  execute: vi.fn<(command: ScheduledTasksCommand) => Promise<ScheduledTasksOutcome>>(),
  navigate: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }))
vi.mock('@/shared/lib/ipc', () => ({
  api: {
    executeScheduledTasks: mocks.execute,
    getBackgroundStart: async () => ({ supported: false, enabled: false }),
    setBackgroundStart: async () => ({ supported: false, enabled: false }),
    listAgentDefinitionDisplay: async () => [],
  },
}))

import { useScheduledTasksNavigationStore } from '../../state/scheduled-tasks-navigation-store'
import { ScheduledTasksPanel } from '../ScheduledTasksPanel'

/** The Scheduled panel in a Chat (ADR 0075, issue #577 slice 8). */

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
  target: { kind: 'launch', projectPath: null, archiveFinishedSessions: false },
})
const TASKS = [
  INTO_CHAT,
  NEW_CHAT,
  heartbeatTask({
    id: 'other-chat',
    name: 'Other chat check',
    projectPath: null,
    target: { kind: 'heartbeat', sessionId: 'chat-2' },
  }),
  scheduledTask({ id: 'project', name: 'Project triage' }),
]

function createCommand() {
  return mocks.execute.mock.calls.find(([command]) => command.operation === 'create')?.[0]
}

describe('Scheduled panel in a Chat', () => {
  beforeEach(() => {
    mocks.execute.mockReset()
    mocks.execute.mockImplementation(async (command) => {
      if (command.operation === 'list') return { effect: 'listed', tasks: TASKS }
      if (command.operation === 'read') {
        return {
          effect: 'read',
          task: TASKS.find((task) => task.id === command.taskId) ?? INTO_CHAT,
          runs: [],
        }
      }
      if (command.operation === 'runs') return { effect: 'runs-listed', runs: [] }
      if (command.operation === 'create') return { effect: 'created', task: NEW_CHAT }
      return {
        effect: 'rejected',
        code: 'task_not_found',
        kind: 'not_found',
        message: 'No such task.',
      }
    })
    useScheduledTasksNavigationStore.setState({ panel: { kind: 'list' } })
  })

  it('lists the Heartbeats into this chat and the Launch schedules that start a new chat', async () => {
    renderWithQueryClient(<ScheduledTasksPanel sessionId="chat-1" projectPath={null} chat />)

    expect(await screen.findByText('Tasks in this chat')).toBeInTheDocument()
    const intoChat = await screen.findByRole('region', { name: 'Into this chat' })
    expect(within(intoChat).getByText('Parcel check')).toBeInTheDocument()
    const newChat = screen.getByRole('region', { name: 'New chat each time' })
    expect(within(newChat).getByText('Morning brief')).toBeInTheDocument()
    expect(screen.queryByText('Other chat check')).toBeNull()
    expect(screen.queryByText('Project triage')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Parcel check/ }))
    expect(await screen.findByRole('region', { name: 'Run history' })).toBeInTheDocument()
    // The detail names the chat, as the panel and the editor do, in Settings too.
    expect(screen.getByText('Runs').nextElementSibling?.textContent).toBe(
      'Into its chat when it is idle',
    )
  })

  it('creates a Heartbeat into this chat, with no Session to choose', async () => {
    renderWithQueryClient(<ScheduledTasksPanel sessionId="chat-1" projectPath={null} chat />)

    fireEvent.click(await screen.findByRole('button', { name: 'New task' }))
    const form = await screen.findByRole('form', { name: 'New Scheduled task' })
    expect(within(form).getByRole('radio', { name: 'Into this chat' })).toBeChecked()
    expect(within(form).queryByLabelText('Session')).toBeNull()
    expect(
      within(form).getByText(
        'A cheaper model here applies only to this Heartbeat’s Runs; the chat keeps its own.',
      ),
    ).toBeInTheDocument()
    fireEvent.change(within(form).getByLabelText('Prompt'), {
      target: { value: 'Check where the parcel is.' },
    })
    fireEvent.change(within(form).getByLabelText('Stop when…'), {
      target: { value: 'The parcel was delivered.' },
    })
    fireEvent.click(within(form).getByRole('button', { name: 'Create task' }))

    await vi.waitFor(() =>
      expect(createCommand()).toMatchObject({
        operation: 'create',
        input: { target: { kind: 'heartbeat', sessionId: 'chat-1' } },
      }),
    )
  })

  it('creates a new chat each time, with no project or workspace to choose', async () => {
    renderWithQueryClient(<ScheduledTasksPanel sessionId="chat-1" projectPath={null} chat />)

    fireEvent.click(await screen.findByRole('button', { name: 'New task' }))
    const form = await screen.findByRole('form', { name: 'New Scheduled task' })
    fireEvent.click(within(form).getByRole('radio', { name: 'New chat each time' }))
    expect(within(form).queryByLabelText('Project')).toBeNull()
    expect(within(form).queryByRole('radiogroup', { name: 'Workspace' })).toBeNull()
    expect(within(form).getByText(/starts a new chat, in a Chat folder of its own/)).toBeVisible()
    fireEvent.change(within(form).getByLabelText('Prompt'), {
      target: { value: 'Summarize the news.' },
    })
    fireEvent.click(within(form).getByRole('switch', { name: 'Archive finished runs' }))
    fireEvent.click(within(form).getByRole('button', { name: 'Create task' }))

    await vi.waitFor(() =>
      expect(createCommand()).toMatchObject({
        operation: 'create',
        input: {
          target: { kind: 'launch', projectPath: null, archiveFinishedSessions: true },
        },
      }),
    )
    const command = createCommand()
    expect(command?.operation === 'create' ? command.input.target : null).not.toHaveProperty(
      'workspace',
    )
  })
})

describe('Scheduled panel in a Session that was a Chat', () => {
  it('lists a Heartbeat into this Session whatever project it was created in', async () => {
    mocks.execute.mockImplementation(async (command) =>
      command.operation === 'list'
        ? {
            effect: 'listed',
            tasks: [{ ...INTO_CHAT, target: { kind: 'heartbeat', sessionId: 'moved' } }],
          }
        : { effect: 'read', task: INTO_CHAT, runs: [] },
    )
    renderWithQueryClient(<ScheduledTasksPanel sessionId="moved" projectPath="/projects/alpha" />)

    const session = await screen.findByRole('region', { name: 'Into this Session' })
    fireEvent.click(within(session).getByRole('button', { name: /Parcel check/ }))
    expect(useScheduledTasksNavigationStore.getState().panel).toEqual({
      kind: 'task',
      taskId: 'parcel',
    })
    expect(await screen.findByRole('region', { name: 'Run history' })).toBeInTheDocument()
  })
})
