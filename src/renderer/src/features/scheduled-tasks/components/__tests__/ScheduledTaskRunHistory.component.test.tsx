import { SCHEDULED_TASK_RUN_PAGE_LIMIT } from '@shared/types/scheduled-task'
import type {
  ScheduledTaskRun,
  ScheduledTasksCommand,
  ScheduledTasksOutcome,
} from '@shared/types/scheduled-task'
import { fireEvent, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { scheduledTasksQueryKeys } from '@/queries/scheduled-tasks'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { scheduledTaskRun } from '@/test-utils/scheduled-task-fixtures'

const mocks = vi.hoisted(() => ({
  execute: vi.fn<(command: ScheduledTasksCommand) => Promise<ScheduledTasksOutcome>>(),
  openSession: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: { executeScheduledTasks: mocks.execute } }))
vi.mock('../../hooks/useOpenScheduledSession', () => ({
  useOpenScheduledSession: () => mocks.openSession,
}))

import { ScheduledTaskRunHistory } from '../ScheduledTaskRunHistory'

const MINUTE = 60_000
const BASE = Date.parse('2026-10-26T06:00:00Z')

let sequence = 0
function run(status: ScheduledTaskRun['status'], patch: Partial<ScheduledTaskRun> = {}) {
  sequence += 1
  const at = BASE + (100 - sequence) * MINUTE
  return scheduledTaskRun({
    id: `run-${String(sequence)}`,
    nominalAt: at,
    firedAt: at,
    status,
    ...patch,
  })
}
const idle = () => run('skipped', { reason: 'wake-check-idle' })
const busy = () => run('skipped', { reason: 'session-busy' })

/** Newest first: Started, 3 idle checks, Failed, 2 busy skips, one lone pi CLI skip, Started. */
function history() {
  sequence = 0
  return [
    run('started', { sessionId: 'session-1', outcome: { value: 'acted', source: 'reported' } }),
    idle(),
    idle(),
    idle(),
    run('failed', { reason: 'model-unavailable' }),
    busy(),
    busy(),
    run('skipped', { reason: 'pi-cli-wrote-last' }),
    run('started'),
  ]
}

function serve(runs: readonly ScheduledTaskRun[]) {
  mocks.execute.mockImplementation(async (command) => {
    if (command.operation === 'runs') return { effect: 'runs-listed', runs: [...runs] }
    throw new Error(`unexpected ${command.operation}`)
  })
}

function renderHistory() {
  return renderWithQueryClient(<ScheduledTaskRunHistory taskId="task-1" timeZone="UTC" />)
}

/** One mounted history whose task the test switches, as the detail does on another row. */
function SwitchingHistory() {
  const [taskId, setTaskId] = useState('task-1')
  return (
    <>
      <Button onClick={() => setTaskId('task-2')}>Other task</Button>
      <ScheduledTaskRunHistory taskId={taskId} timeZone="UTC" />
    </>
  )
}

async function openHistory() {
  const region = await screen.findByRole('region', { name: 'Run history' })
  const toggle = await within(region).findByRole('button', { name: /^History/ })
  fireEvent.click(toggle)
  return region
}

describe('Scheduled task run history', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.execute.mockReset()
  })

  it('starts collapsed on one summary line, with the failed count marked', async () => {
    serve(history())
    renderHistory()

    const region = await screen.findByRole('region', { name: 'Run history' })
    const toggle = await within(region).findByRole('button', { name: /^History/ })
    expect(toggle).toHaveTextContent('History · 9 runs · 2 started · 1 failed · 6 skipped')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(region).queryByRole('list')).toBeNull()
    expect(within(toggle).getByText('1 failed')).toHaveClass('text-error-text')
  })

  it('leaves out a count of none', async () => {
    sequence = 0
    serve([run('started'), run('started')])
    renderHistory()

    const toggle = await screen.findByRole('button', { name: /^History/ })
    expect(toggle).toHaveTextContent(/^History · 2 runs · 2 started$/)
  })

  it('opens onto the list with quiet streaks folded into bands', async () => {
    serve(history())
    renderHistory()
    const region = await openHistory()

    const bands = within(region).getAllByRole('button', { name: /skipped · / })
    expect(bands.map((band) => band.textContent)).toEqual([
      expect.stringMatching(/^3 skipped · Nothing to do · 7:\d\d:\d\d AM – 7:\d\d:\d\d AM GMT/),
      expect.stringMatching(/^2 skipped · The Session was busy until the next fire time · /),
    ])
    // The lone pi CLI skip, the Failed run and both Started runs keep their own rows.
    expect(within(region).getByText('The pi CLI wrote to this Session last')).toBeInTheDocument()
    expect(within(region).getByText('The model is unavailable')).toBeInTheDocument()
    expect(within(region).getAllByText('Started')).toHaveLength(2)
  })

  it('opens a band onto its runs, without repeating their reason, and folds it again', async () => {
    serve(history())
    renderHistory()
    const region = await openHistory()
    const band = within(region).getByRole('button', { name: /^3 skipped/ })

    fireEvent.click(band)
    expect(band).toHaveAttribute('aria-expanded', 'true')
    expect(within(region).getAllByText('Skipped')).toHaveLength(3 + 1)
    expect(within(region).queryByText('Nothing to do')).toBeNull()

    fireEvent.click(band)
    expect(band).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps a message a band does not show on the run that carries it', async () => {
    sequence = 0
    const capacity = (message: string) =>
      run('skipped', { reason: 'host-capacity-reached', message })
    serve([capacity('Active Workers was full.'), capacity('The Worker’s parent was at its limit.')])
    renderHistory()
    const region = await openHistory()

    const band = within(region).getByRole('button', { name: /^2 skipped/ })
    expect(band).toHaveTextContent('Agents were at their Worker limits: Active Workers was full.')
    fireEvent.click(band)
    // The newest run's text is the band's; the older run's own message is not lost.
    expect(within(region).getAllByText(/Worker’s parent was at its limit/)).toHaveLength(1)
    expect(within(region).getAllByText(/Active Workers was full/)).toHaveLength(1)
  })

  it('unfolds and folds every band, only while the filter shows one', async () => {
    serve(history())
    renderHistory()
    const region = await openHistory()

    fireEvent.click(within(region).getByRole('button', { name: 'Unfold all' }))
    for (const band of within(region).getAllByRole('button', { name: /skipped · / })) {
      expect(band).toHaveAttribute('aria-expanded', 'true')
    }
    fireEvent.click(within(region).getByRole('button', { name: 'Fold all' }))
    expect(within(region).getByRole('button', { name: /^3 skipped/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    )

    fireEvent.click(within(region).getByRole('radio', { name: 'Failed 1' }))
    expect(within(region).queryByRole('button', { name: /fold all/i })).toBeNull()
  })

  it.each([
    ['Started 2', 2, 0],
    ['Failed 1', 1, 0],
    ['Skipped 6', 1 + 2, 2],
  ])('filters by %s', async (name, rows, bands) => {
    serve(history())
    renderHistory()
    const region = await openHistory()

    const group = within(region).getByRole('radiogroup', { name: 'Filter by status' })
    fireEvent.click(within(group).getByRole('radio', { name }))
    expect(within(group).getByRole('radio', { name })).toBeChecked()
    expect(within(region).getByLabelText('Scheduled task runs').children).toHaveLength(rows)
    expect(within(region).queryAllByRole('button', { name: /skipped · / })).toHaveLength(bands)
  })

  it('says when no run has the chosen status', async () => {
    serve([run('started')])
    renderHistory()
    const region = await openHistory()

    fireEvent.click(within(region).getByRole('radio', { name: 'Failed 0' }))
    expect(within(region).getByText('No failed runs.')).toBeInTheDocument()
  })

  it('shows older runs a page at a time', async () => {
    sequence = 0
    const many = Array.from({ length: 11 }, () => run('started'))
    serve(many)
    renderHistory()
    const region = await openHistory()

    const list = within(region).getByLabelText('Scheduled task runs')
    expect(within(list).getAllByText('Started')).toHaveLength(8)
    fireEvent.click(within(region).getByRole('button', { name: 'Show older · 3 more runs' }))
    expect(within(list).getAllByText('Started')).toHaveLength(11)
    expect(within(region).queryByRole('button', { name: /Show older/ })).toBeNull()
  })

  it('goes back to the first page when the filter changes', async () => {
    sequence = 0
    serve(Array.from({ length: 20 }, () => run('started')))
    renderHistory()
    const region = await openHistory()
    fireEvent.click(within(region).getByRole('button', { name: /^Show older/ }))
    expect(within(region).getAllByText('Started')).toHaveLength(16)

    fireEvent.click(within(region).getByRole('radio', { name: /^All/ }))
    fireEvent.click(within(region).getByRole('radio', { name: 'Started 20' }))
    expect(within(region).getAllByText('Started')).toHaveLength(8)
  })

  it('keeps the filter and the open bands when the history is closed and opened again', async () => {
    serve(history())
    renderHistory()
    const region = await openHistory()
    fireEvent.click(within(region).getByRole('radio', { name: 'Skipped 6' }))
    fireEvent.click(within(region).getByRole('button', { name: /^3 skipped/ }))

    const toggle = within(region).getByRole('button', { name: /^History/ })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(region).queryByRole('radiogroup')).toBeNull()
    fireEvent.click(toggle)
    expect(within(region).getByRole('radio', { name: 'Skipped 6' })).toBeChecked()
    expect(within(region).getByRole('button', { name: /^3 skipped/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  // A band is keyed by its oldest run: a newer skip joining it must not close it.
  it('keeps a band open when a newer skip joins it', async () => {
    const runs = history()
    serve(runs)
    const { client } = renderHistory()
    const region = await openHistory()
    fireEvent.click(within(region).getByRole('button', { name: /^3 skipped/ }))

    const newer = scheduledTaskRun({
      id: 'run-new',
      status: 'skipped',
      reason: 'wake-check-idle',
      firedAt: BASE + 200 * MINUTE,
      nominalAt: BASE + 200 * MINUTE,
    })
    // Put it between the Started run and the band, as the Host lists a later firing.
    client.setQueryData(scheduledTasksQueryKeys.runs('task-1'), [runs[0], newer, ...runs.slice(1)])
    const band = await within(region).findByRole('button', { name: /^4 skipped · Nothing to do/ })
    expect(band).toHaveAttribute('aria-expanded', 'true')
  })

  it('says the counts cover the latest runs when the Host listed a full page', async () => {
    sequence = 0
    serve(Array.from({ length: SCHEDULED_TASK_RUN_PAGE_LIMIT }, () => run('started')))
    renderHistory()

    const toggle = await screen.findByRole('button', { name: /^History/ })
    expect(toggle).toHaveTextContent('History · latest 100 runs · 100 started')
  })

  it('keeps keyboard focus in the list when Show older runs out, without scrolling to it', async () => {
    sequence = 0
    serve(Array.from({ length: 10 }, () => run('started')))
    renderHistory()
    const region = await openHistory()
    const list = within(region).getByLabelText('Scheduled task runs')
    const focus = vi.spyOn(list, 'focus')

    fireEvent.click(within(region).getByRole('button', { name: /^Show older/ }))
    // The list's top is far above the button: focusing it must not scroll the panel up to it.
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(list).toHaveFocus()
  })

  it('opens the Session a run started', async () => {
    serve(history())
    renderHistory()
    const region = await openHistory()

    fireEvent.click(within(region).getByRole('button', { name: 'Open Session' }))
    expect(mocks.openSession).toHaveBeenCalledWith('session-1')
  })

  it('starts collapsed again for another task', async () => {
    serve(history())
    renderWithQueryClient(<SwitchingHistory />)
    const region = await openHistory()
    fireEvent.click(within(region).getByRole('radio', { name: 'Failed 1' }))

    fireEvent.click(screen.getByRole('button', { name: 'Other task' }))
    const toggle = await screen.findByRole('button', { name: /^History/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(screen.getByRole('radio', { name: /^All/ })).toBeChecked()
  })

  it('says a task that never ran has not run', async () => {
    serve([])
    renderHistory()

    expect(await screen.findByText('This task has not run yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^History/ })).toBeNull()
  })
})
