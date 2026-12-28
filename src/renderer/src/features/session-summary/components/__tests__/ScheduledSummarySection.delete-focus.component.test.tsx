import type { ScheduledTask, ScheduledTasksCommand } from '@shared/types/scheduled-task'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => {
  const tasks: ScheduledTask[] = []
  return { tasks, refuseDelete: { value: false } }
})

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    executeScheduledTasks: async (command: ScheduledTasksCommand) => {
      if (command.operation !== 'delete') return { effect: 'listed', tasks: mocks.tasks }
      if (mocks.refuseDelete.value) {
        return {
          effect: 'rejected',
          code: 'scheduler_unavailable',
          kind: 'conflict',
          message: 'The Session Host is not running.',
        }
      }
      return { effect: 'deleted', taskId: command.taskId }
    },
  },
}))
// Opening a task needs the router; these tests never open one.
vi.mock('@/features/scheduled-tasks', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useOpenScheduledTask: () => vi.fn(),
  useShowScheduledTasks: () => vi.fn(),
}))

import { heartbeatTask } from '@/test-utils/scheduled-task-fixtures'
import { ScheduledSummarySection } from '../ScheduledSummarySection'
import { SessionSummarySection } from '../SessionSummaryPrimitives'

const actionsOf = (name: string) => screen.getByRole('button', { name: `${name} actions` })

/** Deletes a task from its row menu, pressing the question's Delete from the keyboard. */
async function deleteFromMenu(name: string) {
  fireEvent.click(await screen.findByRole('button', { name: `${name} actions` }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }))
  const remove = within(screen.getByRole('alert')).getByRole('button', { name: 'Delete' })
  remove.focus()
  fireEvent.click(remove)
}

beforeEach(() => {
  mocks.refuseDelete.value = false
  mocks.tasks.splice(
    0,
    mocks.tasks.length,
    heartbeatTask(),
    heartbeatTask({ id: 'heartbeat-2', name: 'Review comments' }),
  )
})

describe('Session Summary › Scheduled focus when a deleted task leaves', () => {
  it('moves to the next task’s actions button, and stays there when the Host refuses', async () => {
    mocks.refuseDelete.value = true
    renderWithQueryClient(<ScheduledSummarySection sessionId="session-1" />)

    await deleteFromMenu('CI watch')

    expect(screen.queryByRole('button', { name: 'Open CI watch' })).toBeNull()
    expect(document.activeElement).toBe(actionsOf('Review comments'))
    expect(await screen.findByRole('button', { name: 'Open CI watch' })).toBeInTheDocument()
    expect(document.activeElement).toBe(actionsOf('Review comments'))
  })

  it('moves to the next section’s heading when the only task takes the section with it', async () => {
    mocks.tasks.splice(1)
    renderWithQueryClient(
      <aside>
        <ScheduledSummarySection sessionId="session-1" />
        <SessionSummarySection id="usage" title="Usage" expanded onExpandedChange={vi.fn()}>
          Tokens
        </SessionSummarySection>
      </aside>,
    )

    await deleteFromMenu('CI watch')

    expect(screen.queryByRole('button', { name: 'Open CI watch' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Usage' }))
  })

  it('moves from the last task to the previous one’s actions button', async () => {
    renderWithQueryClient(<ScheduledSummarySection sessionId="session-1" />)

    await deleteFromMenu('Review comments')

    expect(screen.queryByRole('button', { name: 'Open Review comments' })).toBeNull()
    expect(document.activeElement).toBe(actionsOf('CI watch'))
  })
})
