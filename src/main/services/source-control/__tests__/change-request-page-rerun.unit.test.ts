import type { ChangeRequestCheckRerun } from '@shared/types/change-request-hosted'
import { describe, expect, it, vi } from 'vitest'
import { writeChangeRequestFromWindow } from '../change-request-page-api'
import { pageBackend } from './change-request-page-fixtures'
import { fakeDriver, ok } from './change-request-service-fixtures'

/* A re-run the host answers check by check (change-request-page-write-calls.ts). */

const TARGET = { url: 'https://github.com/acme/app/pull/7' }

async function rerun(answers: readonly ChangeRequestCheckRerun[]) {
  const rerunChecks = vi.fn(async () => ok(answers))
  const driver = fakeDriver({ rerunChecks }, { rerunChecks: true })
  const { backend } = pageBackend([driver])
  const write = { action: 'rerun-checks', checkIds: answers.map((answer) => answer.checkId) }
  const answer = await writeChangeRequestFromWindow(TARGET, write, 'apply', backend)
  return answer.ok ? answer.value : answer
}

describe('re-running checks from the Pull requests page', () => {
  it('is done, and says nothing more, when the host re-ran every selected check', async () => {
    await expect(
      rerun([
        { checkId: 'a', rerun: true, detail: null },
        { checkId: 'b', rerun: true, detail: null },
      ]),
    ).resolves.toEqual({ status: 'done', detail: null })
  })

  it("is refused in the host's words when it re-ran none of them", async () => {
    await expect(
      rerun([
        { checkId: 'a', rerun: false, detail: 'This check ran on another host.' },
        { checkId: 'b', rerun: false, detail: 'This check ran on another host.' },
      ]),
    ).resolves.toEqual({
      status: 'refused',
      code: 'rejected',
      message: 'This check ran on another host.',
    })
  })

  it('is done with the checks left out and why when it re-ran some', async () => {
    await expect(
      rerun([
        { checkId: 'a', rerun: true, detail: null },
        { checkId: 'b', rerun: false, detail: 'This check ran on another host.' },
        { checkId: 'c', rerun: false, detail: null },
      ]),
    ).resolves.toEqual({
      status: 'done',
      detail: null,
      notRerun: [
        { checkId: 'b', reason: 'This check ran on another host.' },
        { checkId: 'c', reason: 'The host did not re-run this check.' },
      ],
    })
  })
})
