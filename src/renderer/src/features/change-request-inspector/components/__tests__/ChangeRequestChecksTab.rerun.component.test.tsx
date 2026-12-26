import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { WorkingPath } from '@shared/types/brand'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestChecksTab } from '../ChangeRequestChecksTab'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import { CONTEXT, heldWrite, REFUSED } from './conversation-write-fixtures'
import {
  answerReads,
  inspectorApi,
  pageDetail,
  REQUEST_URL,
  resetInspectorApi,
} from './inspector-fixtures'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const CHECKS: ChangeRequestCheck[] = [
  { id: 'c-pass', name: 'Typecheck', status: 'passed', url: null },
  { id: 'c-fail', name: 'Unit', status: 'failed', url: null },
  { id: 'c-stop', name: 'Lint', status: 'cancelled', url: null },
  { id: 'c-run', name: 'Build', status: 'pending', url: null },
]

function answer(capabilities: Parameters<typeof pageDetail>[0]) {
  answerReads({
    checks: {
      ok: true,
      value: { headCommit: 'abcdef1234567890', state: 'failing', checks: CHECKS },
    },
    detail: pageDetail(capabilities),
    checkLog: {
      ok: true,
      value: {
        checkId: 'c-fail',
        name: 'Unit',
        url: null,
        log: 'expected kept, received removed',
        truncated: false,
        detail: null,
      },
    },
  })
}

function writes() {
  return inspectorApi.writeChangeRequest.mock.calls.map((call) => call[1])
}

describe('re-running checks', () => {
  beforeEach(() => {
    resetInspectorApi()
    answer({ checks: true, rerunChecks: true })
  })

  it('re-runs the head’s failed checks together, pending until the host answers', async () => {
    const user = userEvent.setup()
    const held = heldWrite()
    inspectorApi.writeChangeRequest.mockReturnValue(held.promise)
    renderWithQueryClient(<ChangeRequestChecksTab url={REQUEST_URL} context={CONTEXT} />)
    const rerun = await screen.findByRole('button', { name: 'Re-run failed' })

    await user.click(rerun)
    expect(rerun).toHaveTextContent('Re-running…')
    expect(rerun).toHaveAttribute('aria-disabled', 'true')
    expect(writes()).toEqual([{ action: 'rerun-checks', checkIds: ['c-fail', 'c-stop'] }])

    held.answer(REFUSED)
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot write')
    expect(rerun).toHaveTextContent('Re-run failed')
  })

  it('re-runs one completed check, never a running one', async () => {
    const user = userEvent.setup()
    // Refused, so no re-run is kept for the request: a later test's re-run would join a done one.
    inspectorApi.writeChangeRequest.mockResolvedValue(REFUSED)
    renderWithQueryClient(<ChangeRequestChecksTab url={REQUEST_URL} context={CONTEXT} />)

    await user.click(await screen.findByRole('button', { name: 'Re-run Typecheck' }))
    expect(writes()).toEqual([{ action: 'rerun-checks', checkIds: ['c-pass'] }])
    expect(screen.queryByRole('button', { name: 'Re-run Build' })).toBeNull()
  })

  it('offers no re-run where the host cannot', async () => {
    answer({ checks: true })
    renderWithQueryClient(<ChangeRequestChecksTab url={REQUEST_URL} context={CONTEXT} />)

    expect(await screen.findByText('Unit')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Re-run/u })).toBeNull()
  })

  // Checked against `check.heldForRerun !== true` in ChangeRequestCheckRow.tsx and in
  // ChangeRequestChecksTab.tsx `ChecksWithLog`, and `logOf` in ChangeRequestCheckRow.tsx: a held
  // row's log is the replaced run's.
  it('opens a check’s log, re-runs it, and offers no log of the run it replaced', async () => {
    const user = userEvent.setup()
    answer({ checks: true, rerunChecks: true, checkLogs: true })
    renderWithQueryClient(
      <ChangeRequestPanel
        sessionId="session-a"
        workingPath={WorkingPath('/repo/session-a')}
        requestUrl={REQUEST_URL}
        open
        onClose={vi.fn()}
        onSelectRequest={vi.fn()}
        onOpenDiff={vi.fn()}
        markdown={String}
      />,
    )
    await user.click(await screen.findByRole('tab', { name: /^Checks/u }))
    const panel = within(screen.getByRole('tabpanel'))

    await user.click(await panel.findByRole('button', { name: 'Log of Unit' }))
    expect(await panel.findByText('expected kept, received removed')).toBeInTheDocument()
    await user.click(panel.getByRole('button', { name: 'Re-run Unit' }))
    await waitFor(() =>
      expect(writes()).toEqual([{ action: 'rerun-checks', checkIds: ['c-fail'] }]),
    )

    // The read after the write still lists the old run: the row is held as re-running.
    expect(await panel.findByText('Re-running…')).toBeInTheDocument()
    expect(panel.queryByRole('button', { name: 'Log of Unit' })).toBeNull()
    expect(panel.getByText('Unit').closest('li')).not.toHaveClass('bg-bg-hover')
    expect(panel.queryByText('expected kept, received removed')).toBeNull()
    expect(panel.getByRole('button', { name: 'Log of Typecheck' })).toBeInTheDocument()
  })
})
