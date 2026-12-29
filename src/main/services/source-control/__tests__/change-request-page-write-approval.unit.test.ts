import type { ChangeRequestWrite } from '@shared/types/change-request-write'
import { describe, expect, it, vi } from 'vitest'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import { writeChangeRequestFromWindow } from '../change-request-page-api'
import { pageBackend } from './change-request-page-fixtures'
import { detail, fakeDriver, ok } from './change-request-service-fixtures'

/*
 * Approve and run from the page (#702): a confirmed write pinned to the head the person saw. The
 * dialog names whose code the runs would run, from a fresh read.
 */

const TARGET = { url: 'https://github.com/acme/app/pull/7' }
const HEAD = 'abc1234'
const APPROVE: ChangeRequestWrite = { action: 'approve-workflow-runs', expectedHeadCommit: HEAD }
const waitingOn = { kind: 'workflow-approval' as const, author: 'mona' }

function backendWith(
  checks = [
    { name: 'CI', status: 'pending' as const, url: null, waitingOn },
    { name: 'Lint', status: 'pending' as const, url: null, waitingOn },
    { name: 'Docs', status: 'passed' as const, url: null },
  ],
  approveWorkflowRuns: ChangeRequestDriver['approveWorkflowRuns'] = vi.fn(async () => ok(null)),
  capable = true,
) {
  const driver = fakeDriver(
    {
      detail: vi.fn(async () =>
        ok(detail({ headCommit: HEAD, crossRepository: true, headOwner: 'mona', checks })),
      ),
      approveWorkflowRuns,
    },
    { approveWorkflowRuns: capable },
  )
  return { backend: pageBackend([driver]).backend, approveWorkflowRuns }
}

async function answer(
  write: ChangeRequestWrite,
  phase: 'candidate' | 'apply',
  backend: ReturnType<typeof backendWith>['backend'],
) {
  const result = await writeChangeRequestFromWindow(TARGET, write, phase, backend)
  return result.ok ? result.value : result
}

describe('Approve and run on the page', () => {
  // CONFIRMED_CHANGE_REQUEST_WRITES and confirmationOf had no approval: the write went out unasked.
  // approvalDetail then said "code that mona pushed", wrong when the fork is an organisation's.
  it("asks first, naming the runs and whose fork's code they run, then approves at that head", async () => {
    const { backend, approveWorkflowRuns } = backendWith()

    const candidate = await answer(APPROVE, 'candidate', backend)
    const applied = await answer(APPROVE, 'apply', backend)

    expect(candidate).toEqual({
      status: 'confirm',
      confirmation: {
        title: 'Approve and run workflows',
        message: 'Run 2 workflows on code from mona?',
        detail:
          "acme/app#7\nHead: abc1234\n\nThese workflows will run code from mona's fork (mona:fix), with this repository's GitHub Actions. Read the changes before you approve.\n\n- CI\n- Lint",
        confirmLabel: 'Approve and run',
      },
    })
    expect(applied).toEqual({ status: 'done', detail: null })
    expect(approveWorkflowRuns).toHaveBeenCalledWith(expect.objectContaining({ number: 7 }), {
      expectedHeadCommit: HEAD,
    })
  })

  it('applies nothing the Host did not ask to confirm', async () => {
    const { backend, approveWorkflowRuns } = backendWith()

    await expect(answer(APPROVE, 'apply', backend)).resolves.toMatchObject({ status: 'failed' })
    expect(approveWorkflowRuns).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'new commits arrived',
      write: { ...APPROVE, expectedHeadCommit: 'def5678' },
      checks: undefined,
      expected: {
        status: 'head-moved',
        message:
          'New commits arrived, so no workflow run was approved. Look at them in Commits or Code, then approve again.',
      },
    },
    {
      name: 'no run waits any more',
      write: APPROVE,
      checks: [{ name: 'CI', status: 'passed' as const, url: null }],
      expected: {
        status: 'refused',
        message: 'No workflow run of this head waits for approval any more.',
      },
    },
  ])('refuses before asking when $name', async ({ write, checks, expected }) => {
    const { backend, approveWorkflowRuns } = backendWith(checks)

    await expect(answer(write, 'candidate', backend)).resolves.toMatchObject(expected)
    expect(approveWorkflowRuns).not.toHaveBeenCalled()
  })

  it('approves nothing when new commits arrive between the dialog and the approval', async () => {
    const approveWorkflowRuns = vi.fn(async () => ok(null))
    const reads = [HEAD, 'def5678']
    const driver = fakeDriver(
      {
        detail: vi.fn(async () =>
          ok(
            detail({
              headCommit: reads.shift() ?? 'def5678',
              crossRepository: true,
              headOwner: 'mona',
              checks: [{ name: 'CI', status: 'pending' as const, url: null, waitingOn }],
            }),
          ),
        ),
        approveWorkflowRuns,
      },
      { approveWorkflowRuns: true },
    )
    const { backend } = pageBackend([driver])

    await expect(answer(APPROVE, 'candidate', backend)).resolves.toMatchObject({
      status: 'confirm',
    })
    await expect(answer(APPROVE, 'apply', backend)).resolves.toMatchObject({
      status: 'head-moved',
    })
    expect(approveWorkflowRuns).not.toHaveBeenCalled()
  })

  it("passes on the host's partial refusal as a notice", async () => {
    const notice = 'GitHub approved 1 of 2 workflow runs. GitHub did not approve Lint: Not found.'
    const { backend } = backendWith(
      undefined,
      vi.fn(async () => ({ ...ok(null), notice })),
    )

    await answer(APPROVE, 'candidate', backend)

    await expect(answer(APPROVE, 'apply', backend)).resolves.toEqual({
      status: 'done',
      detail: null,
      notice,
    })
  })

  it('is refused on a host that cannot approve runs', async () => {
    const { backend, approveWorkflowRuns } = backendWith(undefined, undefined, false)

    await answer(APPROVE, 'candidate', backend)

    await expect(answer(APPROVE, 'apply', backend)).resolves.toMatchObject({
      status: 'refused',
      code: 'unsupported',
    })
    expect(approveWorkflowRuns).not.toHaveBeenCalled()
  })
})
