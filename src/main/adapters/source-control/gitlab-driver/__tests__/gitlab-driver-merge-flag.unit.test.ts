import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  bodyOf,
  fakeGlab,
  type GlabReply,
  HEAD,
  http,
  mergeRequestData,
  methodOf,
  ok,
  pathOf,
  PROJECT,
  ranWithout,
  TARGET,
} from './gitlab-driver-fixtures'

/*
 * gitlab-driver-merge.ts, the squash flag a refused squash merge may leave behind: GitLab stores
 * `squash: true` after its checks and before it merges, so a squash merge it then refuses may
 * leave a request that was set to keep its commits set to squash them.
 */

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const MR = `${PROJECT}/merge_requests/7`
const LOST = 'net/http: timeout awaiting response headers'
const MAY_BE_SET = 'GitLab may have set the merge request to squash its commits.'

function sent(calls: ReturnType<typeof fakeGlab>['calls']) {
  return calls.map((call) => [
    methodOf(call),
    pathOf(call),
    call.input === undefined ? null : bodyOf(call),
  ])
}

const squashState = (squash: boolean, squashOnMerge: boolean, squashReadOnly = false) =>
  mergeRequestData({ squash, squashOnMerge, squashReadOnly, diffHeadSha: HEAD })

const mergeWith = (method: 'merge' | 'squash') =>
  ({ action: 'merge', method, expectedHeadCommit: HEAD }) as const

const SQUASH_MERGE = ['PUT', `${MR}/merge`, { sha: HEAD, squash: true }]

describe('the squash flag around a GitLab merge', () => {
  // gitlab-driver-merge.ts afterSquashRefused: `const restored = await setSquashFlag(api, target, false)`.
  it('afterSquashRefused puts the flag back off when GitLab refuses the merge with a reason', async () => {
    const { driver, calls } = gitlab([
      squashState(false, false),
      http(422, { message: 'Branch cannot be merged' }),
      ok({ iid: 7, squash: false }),
    ])
    expect(await driver.runAction?.(TARGET, mergeWith('squash'))).toEqual({
      ok: false,
      code: 'rejected',
      message: 'Branch cannot be merged',
    })
    expect(sent(calls).slice(1)).toEqual([SQUASH_MERGE, ['PUT', MR, { squash: false }]])
  })

  // gitlab-driver-merge.ts afterSquashRefused: `withSentence(refused, `${MAY_BE_SET} OpenWaggle could not set it back.`)`.
  it('afterSquashRefused says the request may now squash when the flag cannot go back', async () => {
    const { driver } = gitlab([
      squashState(false, false),
      http(422, { message: 'Branch cannot be merged' }),
      http(403, { message: '403 Forbidden' }),
    ])
    expect(await driver.runAction?.(TARGET, mergeWith('squash'))).toEqual({
      ok: false,
      code: 'rejected',
      message: `Branch cannot be merged ${MAY_BE_SET} OpenWaggle could not set it back.`,
    })
  })

  // gitlab-driver-merge.ts afterSquashRefused: `if (merged.code === 'unknown') return withSentence(refused, MAY_BE_SET)`.
  it('afterSquashRefused writes nothing after a lost answer, and says the request may now squash', async () => {
    const { driver, calls } = gitlab([squashState(false, false), ranWithout(LOST)])
    const lost = await driver.runAction?.(TARGET, mergeWith('squash'))
    expect(lost).toMatchObject({ ok: false, code: 'unknown' })
    expect(lost?.ok === false ? lost.message : '').toContain(MAY_BE_SET)
    expect(calls).toHaveLength(2)
  })

  // gitlab-driver-merge.ts afterSquashRefused: `if (merged.code !== 'rejected' || merged.message === NOT_ALLOWED) return refused`,
  // and for the 409 `if (HEAD_MOVED.test(merged.message)) return refused`.
  it.each([
    [405, '405 Method Not Allowed', 'rejected'],
    [409, 'SHA does not match HEAD of source branch: abc', 'head-moved'],
    [403, '403 Forbidden', 'forbidden'],
  ] as const)(
    'afterSquashRefused writes nothing after a %i, which GitLab answers before it stores the flag',
    async (status, message, code) => {
      const { driver, calls } = gitlab([squashState(false, false), http(status, { message })])
      const refused = await driver.runAction?.(TARGET, mergeWith('squash'))
      expect(refused).toMatchObject({ ok: false, code })
      expect(refused?.ok === false ? refused.message : '').not.toContain(MAY_BE_SET)
      expect(sent(calls).slice(1)).toEqual([SQUASH_MERGE])
    },
  )

  // gitlab-driver-merge.ts flagToClear: `squashWasOff: squash && !request.value.squash`.
  it('writes nothing after a refused squash merge of a request already set to squash', async () => {
    const { driver, calls } = gitlab([
      squashState(true, true),
      http(422, { message: 'Branch cannot be merged' }),
    ])
    await driver.runAction?.(TARGET, mergeWith('squash'))
    expect(sent(calls).slice(1)).toEqual([SQUASH_MERGE])
  })

  // gitlab-driver-merge.ts flagNotCleared: `const set = failure.code === 'unknown' ? 'may not have set' : 'did not set'`.
  it('flagNotCleared says GitLab may not have kept the commits when the clear answer was lost', async () => {
    const { driver, calls } = gitlab([squashState(true, true), ranWithout(LOST)])
    const lost = await driver.runAction?.(TARGET, mergeWith('merge'))
    expect(lost).toMatchObject({ ok: false, code: 'unknown' })
    expect(lost?.ok === false ? lost.message : '').toMatch(
      /^GitLab may not have set the merge request to keep its commits, so OpenWaggle did not merge it\. /u,
    )
    expect(calls).toHaveLength(2)
  })

  // gitlab-driver-merge.ts afterClearedFlag: `const stays = restored?.code === 'unknown' ? 'it may stay set' : 'it stays set'`.
  it('afterClearedFlag says the request may stay set to keep its commits when the restore answer was lost', async () => {
    const { driver } = gitlab([
      squashState(true, true),
      ok({ iid: 7, squash: false }),
      http(422, { message: 'Branch cannot be merged' }),
      ranWithout(LOST),
    ])
    expect(await driver.runAction?.(TARGET, mergeWith('merge'))).toEqual({
      ok: false,
      code: 'rejected',
      message:
        "Branch cannot be merged OpenWaggle cleared the merge request's squash setting for this merge, and it may stay set to keep its commits.",
    })
  })

  // gitlab-driver-merge.ts flagToClear: `const clear = !squash && allowed.length > 1 && request.value.squash`.
  it('flagToClear sends no clear for a merge commit on a project that never squashes', async () => {
    // GitLab ignores a stored flag the project's rule overrides, so a clear would be a needless
    // write, refused to a person who may merge but not edit.
    const { driver, calls } = gitlab([squashState(true, false, true), ok({ state: 'merged' })])
    expect(await driver.runAction?.(TARGET, mergeWith('merge'))).toEqual({ ok: true, value: null })
    expect(sent(calls).slice(1)).toEqual([['PUT', `${MR}/merge`, { sha: HEAD, squash: false }]])
  })
})
