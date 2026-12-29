import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { screen, waitFor, within } from '@testing-library/react'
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

/** `olderHost`: capabilities with no `approveWorkflowRuns` key, as a Host from before it sends. */
function answerChecks(checks: readonly ChangeRequestCheck[], olderHost = false) {
  const detail = pageDetail({ checks: true, checkLogs: true, rerunChecks: true })
  if (detail.ok) {
    const capabilities = { ...detail.value.capabilities, approveWorkflowRuns: true }
    if (olderHost) Reflect.deleteProperty(capabilities, 'approveWorkflowRuns')
    answerReads({
      checks: { ok: true, value: { headCommit: 'abc1234', state: 'pending', checks } },
      detail: { ...detail, value: { ...detail.value, capabilities } },
    })
  }
}

function show(checks: readonly ChangeRequestCheck[], olderHost = false) {
  answerChecks(checks, olderHost)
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

describe('Approve and run', () => {
  // ChangeRequestWorkflowApproval.tsx did not exist: a waiting run could only be approved on GitHub.
  it('approves the waiting runs of the head the person saw', async () => {
    const user = userEvent.setup()
    show([WAITING_RUN, { ...WAITING_RUN, id: 'workflow-run:2', name: 'CI' }])

    expect(
      await screen.findByText("2 workflow runs wait for a maintainer's approval."),
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Approve and run' }))

    expect(inspectorApi.writeChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      { action: 'approve-workflow-runs', expectedHeadCommit: 'abc1234' },
    )
  })

  // The bar returned null once no run waited, and the focused button went with it: focus fell to
  // the page body.
  it('moves focus to the first group of checks once the approved runs no longer wait', async () => {
    inspectorApi.writeChangeRequest.mockImplementation(async () => {
      answerChecks([{ ...RUNNING, name: 'Performance Gate' }])
      return { status: 'done', detail: null }
    })
    const user = userEvent.setup()
    show([WAITING_RUN])

    await user.click(await screen.findByRole('button', { name: 'Approve and run' }))

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Running · 1' })).toHaveFocus())
  })

  it("shows the host's refusal under the control", async () => {
    inspectorApi.writeChangeRequest.mockResolvedValue(REFUSED)
    const user = userEvent.setup()
    show([WAITING_RUN])

    await user.click(await screen.findByRole('button', { name: 'Approve and run' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      REFUSED.status === 'refused' ? REFUSED.message : '',
    )
  })

  // A Host from before the capability sends no `approveWorkflowRuns`: the window must not send a
  // write that Host cannot decode.
  it('offers no approval where the host cannot approve, and still says the runs wait', async () => {
    show([WAITING_RUN], true)

    expect(
      await screen.findByText("1 workflow run waits for a maintainer's approval."),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Approve and run' })).toBeNull()
  })
})
