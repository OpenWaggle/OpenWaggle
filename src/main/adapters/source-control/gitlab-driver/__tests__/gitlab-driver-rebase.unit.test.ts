import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  fakeGlab,
  type GlabReply,
  http,
  methodOf,
  ok,
  pathOf,
  PROJECT,
  TARGET,
} from './gitlab-driver-fixtures'

/*
 * gitlab-driver-rebase.ts `rebase`. GitLab's `PUT …/rebase` answers 202 and rebases later in a
 * worker; before the wait the driver answered done at once, so a rebase that later failed, or was
 * still running, read as an updated branch.
 */

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  const waits: number[] = []
  const pause = (ms: number) => {
    waits.push(ms)
    return Promise.resolve()
  }
  return { ...fake, waits, driver: createGitlabChangeRequests({ glab: fake.glab, pause }).driver }
}

const MR = `${PROJECT}/merge_requests/7`
const REBASE = { action: 'update-branch', method: 'rebase' } as const
/** GitLab's 202 answer to `PUT …/rebase` (lib/api/merge_requests.rb). */
const STARTED = http(202, { rebase_in_progress: true })

function state(sha: string, mergeError: string | null, running: boolean) {
  return ok({ sha, merge_error: mergeError, rebase_in_progress: running })
}

describe('GitLab update branch by rebase', () => {
  it('rebase answers done only after GitLab finished it', async () => {
    const { driver, calls, waits } = gitlab([
      state('old', null, false),
      STARTED,
      state('old', null, true),
      state('new', null, false),
    ])
    expect(await driver.runAction?.(TARGET, REBASE)).toEqual({ ok: true, value: null })
    expect(calls.map((call) => `${methodOf(call)} ${pathOf(call)}`)).toEqual([
      `GET ${MR}?include_rebase_in_progress=true`,
      `PUT ${MR}/rebase`,
      `GET ${MR}?include_rebase_in_progress=true`,
      `GET ${MR}?include_rebase_in_progress=true`,
    ])
    expect(waits).toEqual([1_500, 1_500])
  })

  it("rebase answers GitLab's sentence when the rebase failed and left the head", async () => {
    const conflict = 'Rebase failed: Rebase locally, resolve all conflicts, then push the branch.'
    const { driver } = gitlab([state('old', null, false), STARTED, state('old', conflict, false)])
    expect(await driver.runAction?.(TARGET, REBASE)).toEqual({
      ok: false,
      code: 'rejected',
      message: conflict,
    })
  })

  it('rebase reads an older merge_error as no failure once the head moved', async () => {
    const older = 'Rebase failed: Rebase locally, resolve all conflicts, then push the branch.'
    const { driver } = gitlab([state('old', older, false), STARTED, state('new', older, false)])
    expect(await driver.runAction?.(TARGET, REBASE)).toEqual({ ok: true, value: null })
  })

  it('rebase answers done with a notice when GitLab is still rebasing after 30 s', async () => {
    const running = Array.from({ length: 20 }, () => state('old', null, true))
    const { driver, calls } = gitlab([state('old', null, false), STARTED, ...running])
    expect(await driver.runAction?.(TARGET, REBASE)).toEqual({
      ok: true,
      value: null,
      notice:
        'GitLab started the rebase and it was still running after 30 s. Read the merge request again to see whether it finished.',
    })
    expect(calls).toHaveLength(22)
  })
})
