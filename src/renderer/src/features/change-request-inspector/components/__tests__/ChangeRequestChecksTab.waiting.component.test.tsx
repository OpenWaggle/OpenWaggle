import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestChecksPane } from '../ChangeRequestChecksPane'
import { CONTEXT } from './conversation-write-fixtures'
import { answerReads, pageDetail, REQUEST_URL, resetInspectorApi } from './inspector-fixtures'

/*
 * A GitHub workflow run that waits for a maintainer's approval: `pending` with `waitingOn`. It is
 * neither failed nor running, and has nothing to re-run or read.
 */

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const WAITING_RUN: ChangeRequestCheck = {
  id: 'workflow-run:52176783480',
  name: 'Performance Gate',
  status: 'pending',
  url: 'https://github.com/o/r/actions/runs/52176783480',
  description: 'This workflow run waits for a maintainer to approve it.',
  hasLog: false,
  rerunnable: false,
  waitingOn: { kind: 'workflow-approval', author: 'mona' },
}
const RUNNING: ChangeRequestCheck = {
  id: 'check-run:2',
  name: 'Build',
  status: 'pending',
  url: null,
}

function show(checks: readonly ChangeRequestCheck[]) {
  answerReads({
    checks: { ok: true, value: { headCommit: 'abc123', state: 'pending', checks } },
    detail: pageDetail({ checks: true, checkLogs: true, rerunChecks: true }),
  })
  renderWithQueryClient(<ChangeRequestChecksPane url={REQUEST_URL} context={CONTEXT} logs />)
}

beforeEach(() => {
  resetInspectorApi()
})

describe('a check that waits for approval', () => {
  // change-request-check-groups.ts grouped by status alone, so the waiting run sat under Running.
  it('has its own group before Running, with no Log or Re-run', async () => {
    show([RUNNING, WAITING_RUN])

    const waiting = await screen.findByRole('region', { name: 'Waiting for approval · 1' })
    const row = within(waiting)
    expect(row.getByText('Performance Gate')).toBeInTheDocument()
    expect(row.getByText(WAITING_RUN.description ?? '')).toBeInTheDocument()
    expect(row.queryByRole('button', { name: 'Log of Performance Gate' })).toBeNull()
    expect(row.queryByRole('button', { name: 'Re-run Performance Gate' })).toBeNull()
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(headings).toEqual(['Waiting for approval · 1', 'Running · 1'])
  })
})
