import type {
  ScheduledTask,
  ScheduledTasksCommand,
  ScheduledTasksOutcome,
} from '@shared/types/scheduled-task'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => {
  const tasks: ScheduledTask[] = []
  return {
    tasks,
    deleteOutcome: vi.fn<(taskId: string) => ScheduledTasksOutcome>(),
    openTask: vi.fn(),
    show: vi.fn(),
    runNow: vi.fn(),
    setEnabled: vi.fn(),
  }
})

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    executeScheduledTasks: async (command: ScheduledTasksCommand) =>
      command.operation === 'delete'
        ? mocks.deleteOutcome(command.taskId)
        : { effect: 'listed', tasks: mocks.tasks },
  },
}))
vi.mock('@/features/scheduled-tasks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/scheduled-tasks')>()
  return {
    ...actual,
    useOpenScheduledTask: () => mocks.openTask,
    useShowScheduledTasks: () => mocks.show,
    useRunScheduledTaskNow: () => ({ mutate: mocks.runNow }),
    useSetScheduledTaskEnabled: () => ({ setEnabled: mocks.setEnabled, error: null }),
  }
})

import {
  heartbeatSettings,
  heartbeatTask,
  scheduledTask,
  scheduledTaskRun,
} from '@/test-utils/scheduled-task-fixtures'
import { useUIStore } from '@/shell/ui-store'
import { ScheduledSummarySection } from '../ScheduledSummarySection'

describe('Session Summary › Scheduled', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.tasks.splice(
      0,
      mocks.tasks.length,
      heartbeatTask(),
      heartbeatTask({ id: 'heartbeat-2', name: 'Review comments', enabled: false }),
      scheduledTask({ recentSessionIds: ['session-launched'] }),
    )
  })

  it('lists the Heartbeats that run in this Session and opens one where the user is', async () => {
    renderWithQueryClient(<ScheduledSummarySection sessionId="session-1" />)

    const row = await screen.findByRole('button', { name: 'Open CI watch' })
    // Seconds and the UTC offset, as everywhere a next run shows; a 30-minute Heartbeat is exact.
    expect(row).toHaveAttribute(
      'title',
      expect.stringMatching(/^Next run: .*:\d\d:\d\d.*GMT[^±]*$/),
    )
    expect(screen.getByRole('button', { name: 'Open Review comments' })).toHaveAttribute(
      'title',
      'Paused',
    )
    expect(screen.queryByText(/Started by/)).toBeNull()
    fireEvent.click(row)
    expect(mocks.openTask).toHaveBeenCalledWith('heartbeat-1')
  })

  it('says a daily Heartbeat’s next run may be up to 5 minutes off', async () => {
    mocks.tasks.splice(
      0,
      mocks.tasks.length,
      heartbeatTask({ schedule: { kind: 'daily', at: '09:00' } }),
    )
    renderWithQueryClient(<ScheduledSummarySection sessionId="session-1" />)

    const row = await screen.findByRole('button', { name: 'Open CI watch' })
    expect(row).toHaveAttribute('title', expect.stringMatching(/^Next run: .*GMT.* ± up to 5 min$/))
  })

  it('shows a Heartbeat’s next run on its own clock, as the task detail does', async () => {
    mocks.tasks.splice(0, mocks.tasks.length, heartbeatTask({ timeZone: 'Asia/Tokyo' }))
    renderWithQueryClient(<ScheduledSummarySection sessionId="session-1" />)

    const row = await screen.findByRole('button', { name: 'Open CI watch' })
    expect(row).toHaveAttribute('title', expect.stringMatching(/^Next run: .*6:00:00 PM GMT\+9$/))
  })

  it('names the Launch schedule that started this Session', async () => {
    renderWithQueryClient(<ScheduledSummarySection sessionId="session-launched" />)

    expect(await screen.findByRole('button', { name: 'Open Morning triage' })).toHaveTextContent(
      'Started by Morning triage',
    )
  })

  it('offers the quick actions in the row menu and a new Heartbeat for this Session', async () => {
    renderWithQueryClient(<ScheduledSummarySection sessionId="session-1" />)

    fireEvent.contextMenu(await screen.findByRole('button', { name: 'Open CI watch' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pause' }))
    expect(mocks.setEnabled).toHaveBeenCalledWith('heartbeat-1', false)

    fireEvent.click(screen.getByRole('button', { name: 'CI watch actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Run now' }))
    expect(mocks.runNow).toHaveBeenCalledWith('heartbeat-1')

    fireEvent.click(screen.getByRole('button', { name: 'CI watch actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(mocks.show).toHaveBeenCalledWith({ kind: 'edit', taskId: 'heartbeat-1' })

    fireEvent.click(screen.getByRole('button', { name: 'New Heartbeat for this Session' }))
    expect(mocks.show).toHaveBeenCalledWith({
      kind: 'new',
      defaults: { kind: 'heartbeat', sessionId: 'session-1' },
    })
  })

  it('opens a new task in a Chat as one into this chat, or a new chat each time (ADR 0076)', async () => {
    renderWithQueryClient(<ScheduledSummarySection sessionId="session-1" chat />)

    fireEvent.click(await screen.findByRole('button', { name: 'New Heartbeat for this chat' }))
    expect(mocks.show).toHaveBeenCalledWith({
      kind: 'new',
      defaults: { kind: 'heartbeat', sessionId: 'session-1', chat: true },
    })
  })

  it('confirms a delete under its row, hides the row at once, and brings it back with a toast when refused', async () => {
    mocks.deleteOutcome.mockReturnValue({
      effect: 'rejected',
      code: 'scheduler_unavailable',
      kind: 'conflict',
      message: 'The Session Host is not running.',
    })
    renderWithQueryClient(<ScheduledSummarySection sessionId="session-1" />)

    fireEvent.contextMenu(await screen.findByRole('button', { name: 'Open Review comments' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }))
    const confirmation = screen.getByRole('alert')
    expect(confirmation).toHaveTextContent('Delete Review comments?')
    expect(
      screen.getByRole('button', { name: 'Open Review comments' }).parentElement
        ?.nextElementSibling,
    ).toBe(confirmation)

    fireEvent.click(within(confirmation).getByRole('button', { name: 'Delete' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open Review comments' })).toBeNull()
    expect(mocks.deleteOutcome).toHaveBeenCalledWith('heartbeat-2')

    expect(await screen.findByRole('button', { name: 'Open Review comments' })).toBeInTheDocument()
    expect(useUIStore.getState().toastData?.message).toBe(
      'Could not delete the task: The Session Host is not running.',
    )
  })

  it('starts the delete question on Cancel, which hands focus back to the row menu', async () => {
    renderWithQueryClient(<ScheduledSummarySection sessionId="session-1" />)

    fireEvent.contextMenu(await screen.findByRole('button', { name: 'Open Review comments' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }))
    const cancel = within(screen.getByRole('alert')).getByRole('button', { name: 'Cancel' })
    expect(cancel).toHaveFocus()

    fireEvent.click(cancel)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Review comments actions' })).toHaveFocus()
    expect(mocks.deleteOutcome).not.toHaveBeenCalled()
  })

  it('renders nothing for a Session no task touches', async () => {
    const { container } = renderWithQueryClient(<ScheduledSummarySection sessionId="other" />)
    await vi.waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it('shows a skipped Wake check and an Auto-pause on the Heartbeat row', async () => {
    mocks.tasks.splice(
      0,
      mocks.tasks.length,
      heartbeatTask({
        heartbeat: heartbeatSettings({
          wakeCheck: {
            command: 'true',
            onFailure: 'wake',
            approval: 'approved',
            pendingSince: null,
          },
        }),
        lastRun: scheduledTaskRun({
          status: 'skipped',
          reason: 'wake-check-idle',
          wakeCheck: 'idle',
        }),
      }),
      heartbeatTask({
        id: 'heartbeat-2',
        name: 'Review comments',
        enabled: false,
        heartbeat: heartbeatSettings({
          autoPause: { reason: 'done', message: 'auto-paused: done — merged', since: 1 },
        }),
      }),
    )
    renderWithQueryClient(<ScheduledSummarySection sessionId="session-1" />)

    const gated = await screen.findByRole('button', { name: 'Open CI watch' })
    expect(gated).toHaveTextContent('Nothing to do')
    expect(gated).toHaveAttribute('title', expect.stringMatching(/^Last check .* · nothing to do/))
    const paused = screen.getByRole('button', { name: 'Open Review comments' })
    expect(paused).toHaveTextContent('Auto-paused')
    expect(paused).toHaveAttribute('title', 'auto-paused: done — merged')
  })
})
