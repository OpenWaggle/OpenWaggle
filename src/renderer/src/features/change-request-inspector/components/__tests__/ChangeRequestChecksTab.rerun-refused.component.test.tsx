import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestChecksTab } from '../ChangeRequestChecksTab'
import { CONTEXT } from './conversation-write-fixtures'
import {
  answerReads,
  inspectorApi,
  pageDetail,
  REQUEST_URL,
  resetInspectorApi,
} from './inspector-fixtures'

/*
 * A re-run the host refuses (TanStack Source keeps no run of a check it copies from GitHub): the
 * row says the host's reason and is not held as re-running.
 */

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const COPIED = 'This check did not run on TanStack Source CI, which keeps no log or re-run of it.'

const CHECKS: ChangeRequestCheck[] = [
  { id: 'c-unit', name: 'Unit', status: 'failed', url: null },
  { id: 'c-lint', name: 'Lint', status: 'failed', url: null },
]

function rowOf(name: string) {
  const row = screen.getByText(name).closest('li')
  if (row === null) throw new Error(`no row for ${name}`)
  return within(row)
}

beforeEach(() => {
  resetInspectorApi()
  answerReads({
    checks: { ok: true, value: { headCommit: 'abc123', state: 'failing', checks: CHECKS } },
    detail: pageDetail({ checks: true, rerunChecks: true }),
  })
})

describe('a re-run the host refuses', () => {
  // Checked against `setError(writeFailureMessage(result))` in ChangeRequestCheckRerun.tsx: a
  // re-run refused for its one check says so in its row and holds nothing.
  it('says why in the row when the host refuses its one check', async () => {
    const refused: ChangeRequestWriteResult = {
      status: 'refused',
      code: 'rejected',
      message: COPIED,
    }
    inspectorApi.writeChangeRequest.mockResolvedValue(refused)
    const user = userEvent.setup()
    renderWithQueryClient(<ChangeRequestChecksTab url={REQUEST_URL} context={CONTEXT} />)

    await user.click(await screen.findByRole('button', { name: 'Re-run Lint' }))

    expect(await rowOf('Lint').findByRole('alert')).toHaveTextContent(COPIED)
    expect(screen.queryByText('Re-running…')).toBeNull()
  })

  // Checked against `notRerun` in `noteCheckRerun`'s call (queries/change-request-page-writes.ts)
  // and `refused` in ChangeRequestCheckRow.tsx: every selected check was held as re-running, the
  // refused one too, and its row said nothing of why.
  it('holds only the checks the host re-ran, and says why for the others', async () => {
    const partial: ChangeRequestWriteResult = {
      status: 'done',
      detail: null,
      notRerun: [{ checkId: 'c-lint', reason: COPIED }],
    }
    inspectorApi.writeChangeRequest.mockResolvedValue(partial)
    const user = userEvent.setup()
    renderWithQueryClient(<ChangeRequestChecksTab url={REQUEST_URL} context={CONTEXT} />)

    await user.click(await screen.findByRole('button', { name: 'Re-run failed' }))

    expect(await rowOf('Unit').findByText('Re-running…')).toBeInTheDocument()
    expect(rowOf('Lint').getByRole('alert')).toHaveTextContent(COPIED)
    expect(rowOf('Lint').queryByText('Re-running…')).toBeNull()
  })
})
