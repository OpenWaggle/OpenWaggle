import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestChecksPane } from '../ChangeRequestChecksPane'
import { CONTEXT, REFUSED } from './conversation-write-fixtures'
import {
  answerReads,
  inspectorApi,
  pageDetail,
  REQUEST_URL,
  resetInspectorApi,
} from './inspector-fixtures'

/*
 * A check offers Log and Re-run only where the host keeps them for it (`hasLog`, `rerunnable`):
 * TanStack Source keeps neither for a check it copies from GitHub. Without the flags, the host's
 * `checkLogs` and `rerunChecks` decide.
 */

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const SOURCE_JOB: ChangeRequestCheck = {
  id: 'job-1',
  name: 'Source CI',
  status: 'failed',
  url: null,
  hasLog: true,
  rerunnable: true,
}
const COPIED: ChangeRequestCheck = {
  id: 'check:github:Unit',
  name: 'Unit',
  status: 'failed',
  url: null,
  hasLog: false,
  rerunnable: false,
}
const UNFLAGGED: ChangeRequestCheck = { id: 'old', name: 'Lint', status: 'failed', url: null }

function answer(checks: readonly ChangeRequestCheck[]) {
  answerReads({
    checks: { ok: true, value: { headCommit: 'abc123', state: 'failing', checks } },
    detail: pageDetail({ checks: true, checkLogs: true, rerunChecks: true }),
  })
}

function rowOf(name: string) {
  const row = screen.getByText(name).closest('li')
  if (row === null) throw new Error(`no row for ${name}`)
  return within(row)
}

function showPane() {
  renderWithQueryClient(<ChangeRequestChecksPane url={REQUEST_URL} context={CONTEXT} logs />)
}

beforeEach(() => {
  resetInspectorApi()
  // Refused, so no re-run holds a row for the next test.
  inspectorApi.writeChangeRequest.mockResolvedValue(REFUSED)
})

describe('a check’s own log and re-run', () => {
  // Checked against `check.hasLog === false` in `logOf` and `check.rerunnable !== false` in
  // ChangeRequestCheckRow.tsx: a copied check offered a Log that only said it has none and a
  // Re-run the host refused.
  it('offers neither on a check the host keeps no log or re-run of', async () => {
    answer([SOURCE_JOB, COPIED, UNFLAGGED])
    showPane()

    expect(await screen.findByText('Unit')).toBeInTheDocument()
    expect(rowOf('Unit').queryByRole('button', { name: 'Log of Unit' })).toBeNull()
    expect(rowOf('Unit').queryByRole('button', { name: 'Re-run Unit' })).toBeNull()
    for (const name of ['Source CI', 'Lint']) {
      expect(rowOf(name).getByRole('button', { name: `Log of ${name}` })).toBeInTheDocument()
      expect(rowOf(name).getByRole('button', { name: `Re-run ${name}` })).toBeInTheDocument()
    }
  })

  // Checked against `rerunnable !== false` in ChangeRequestChecksTab.tsx's `failedIds`: Re-run
  // failed sent the copied check too.
  it('re-runs only the failed checks that can re-run', async () => {
    answer([SOURCE_JOB, COPIED, UNFLAGGED])
    const user = userEvent.setup()
    showPane()

    await user.click(await screen.findByRole('button', { name: 'Re-run failed' }))

    expect(inspectorApi.writeChangeRequest.mock.calls.map((call) => call[1])).toEqual([
      { action: 'rerun-checks', checkIds: ['job-1', 'old'] },
    ])
  })

  // Checked against `failedIds.length > 0` over the re-runnable checks: Re-run failed showed for
  // failed checks none of which can re-run.
  it('offers no Re-run failed when no failed check can re-run', async () => {
    answer([COPIED])
    showPane()

    expect(await screen.findByText('Unit')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Re-run failed' })).toBeNull()
  })
})
