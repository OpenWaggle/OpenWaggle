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

/** A driver whose clock moves only by its pauses and by `readMs` for each glab call. */
function gitlab(replies: readonly GlabReply[], readMs = 0) {
  const fake = fakeGlab(replies)
  const waits: number[] = []
  let clock = 0
  const pause = (ms: number) => {
    waits.push(ms)
    clock += ms
    return Promise.resolve()
  }
  const glab: typeof fake.glab = (...args) => {
    clock += readMs
    return fake.glab(...args)
  }
  const now = () => clock
  return { ...fake, waits, driver: createGitlabChangeRequests({ glab, pause, now }).driver }
}

const STILL_RUNNING =
  'GitLab started the rebase and it was still running after 30 s. Read the merge request again to see whether it finished.'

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

  it.each([
    ['the new head', 'new', 'Merge failed: something'],
    ['no merge_error', 'old', null],
  ] as const)(
    'rebase reads an earlier merge_error the worker left as done when a second read shows %s',
    async (_shown, sha, mergeError) => {
      // The request's sha can lag the branch after the worker ended (review round 2, P2-2).
      const earlier = 'Merge failed: something'
      const { driver, calls } = gitlab([
        state('old', earlier, false),
        STARTED,
        state('old', earlier, false),
        state(sha, mergeError, false),
      ])
      expect(await driver.runAction?.(TARGET, REBASE)).toEqual({ ok: true, value: null })
      expect(calls).toHaveLength(4)
    },
  )

  it('rebase answers the same failure again when a second read still shows it on the old head', async () => {
    const conflict = 'Rebase failed: Rebase locally, resolve all conflicts, then push the branch.'
    const { driver, calls } = gitlab([
      state('old', conflict, false),
      STARTED,
      state('old', conflict, false),
      state('old', conflict, false),
    ])
    expect(await driver.runAction?.(TARGET, REBASE)).toEqual({
      ok: false,
      code: 'rejected',
      message: conflict,
    })
    expect(calls).toHaveLength(4)
  })

  it('outcomeOf answers done when the worker cleared merge_error, before the head shows', async () => {
    const { driver } = gitlab([
      state('old', 'Merge failed: something', false),
      STARTED,
      state('old', null, false),
    ])
    expect(await driver.runAction?.(TARGET, REBASE)).toEqual({ ok: true, value: null })
  })

  it('rebase reads an older merge_error as no failure once the head moved', async () => {
    const older = 'Rebase failed: Rebase locally, resolve all conflicts, then push the branch.'
    const { driver } = gitlab([state('old', older, false), STARTED, state('new', older, false)])
    expect(await driver.runAction?.(TARGET, REBASE)).toEqual({ ok: true, value: null })
  })

  // gitlab-driver-rebase.ts outcomeOf: `if (after.merge_error !== before.merge_error) return rejected(after.merge_error)`.
  it('outcomeOf answers a new merge_error as a failure though a push moved the head meanwhile', async () => {
    const hook = 'The rebase pre-receive hook failed: the branch is locked.'
    const { driver, calls } = gitlab([
      state('old', null, false),
      STARTED,
      state('new', hook, false),
    ])
    expect(await driver.runAction?.(TARGET, REBASE)).toEqual({
      ok: false,
      code: 'rejected',
      message: hook,
    })
    expect(calls).toHaveLength(3)
  })

  // gitlab-driver-rebase.ts rebase: `return last === SAME_ERROR ? rejected(again.value.merge_error) : last`.
  it('rebase answers the new merge_error a second read shows, though the head moved', async () => {
    const earlier = 'Merge failed: something'
    const hook = 'The rebase pre-receive hook failed: the branch is locked.'
    const { driver } = gitlab([
      state('old', earlier, false),
      STARTED,
      state('old', earlier, false),
      state('new', hook, false),
    ])
    expect(await driver.runAction?.(TARGET, REBASE)).toEqual({
      ok: false,
      code: 'rejected',
      message: hook,
    })
  })

  it('rebase answers done with a notice when GitLab is still rebasing after 30 s', async () => {
    const running = Array.from({ length: 20 }, () => state('old', null, true))
    const { driver, calls } = gitlab([state('old', null, false), STARTED, ...running])
    expect(await driver.runAction?.(TARGET, REBASE)).toEqual({
      ok: true,
      value: null,
      notice: STILL_RUNNING,
    })
    expect(calls).toHaveLength(22)
  })

  it('rebase stops waiting at the deadline by the clock when each read is slow', async () => {
    // Before the deadline, twenty slow reads ran for 50 s or more under a notice saying 30 s.
    const running = Array.from({ length: 20 }, () => state('old', null, true))
    const { driver, calls } = gitlab([state('old', null, false), STARTED, ...running], 8_500)
    expect(await driver.runAction?.(TARGET, REBASE)).toEqual({
      ok: true,
      value: null,
      notice: STILL_RUNNING,
    })
    // Two calls before the wait, then three reads of 1.5 s + 8.5 s reach 30 s.
    expect(calls).toHaveLength(5)
  })
})
