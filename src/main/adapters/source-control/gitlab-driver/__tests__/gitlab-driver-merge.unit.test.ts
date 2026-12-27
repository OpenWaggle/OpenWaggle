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
 * gitlab-driver-merge.ts. GitLab's merge call applies `squash` only when it is true, and after its
 * own checks, so "Create a merge commit" on a request GitLab created with its squash flag on (a
 * project that encourages squashing) landed one squashed commit unless the flag is cleared first;
 * a squash merge needs no write of its own, and a clear the merge does not use is put back.
 */

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const MR = `${PROJECT}/merge_requests/7`

function sent(calls: ReturnType<typeof fakeGlab>['calls']) {
  return calls.map((call) => [
    methodOf(call),
    pathOf(call),
    call.input === undefined ? null : bodyOf(call),
  ])
}

/** The squash state as GitLab answers it: the stored flag, what a merge would do, the rule. */
function squashState(
  squash: boolean,
  squashOnMerge: boolean,
  squashReadOnly = false,
  diffHeadSha = HEAD,
) {
  return mergeRequestData({ squash, squashOnMerge, squashReadOnly, diffHeadSha })
}

const KEPT =
  "OpenWaggle cleared the merge request's squash setting for this merge, and it stays set to keep its commits."

function mergeWith(method: 'merge' | 'squash' | 'rebase') {
  return { action: 'merge', method, expectedHeadCommit: HEAD } as const
}

describe('A GitLab merge', () => {
  it('flagToClear clears a stored squash flag before "Create a merge commit"', async () => {
    const { driver, calls } = gitlab([
      squashState(true, true),
      ok({ iid: 7, squash: false }),
      ok({ iid: 7, state: 'merged' }),
    ])
    expect(await driver.runAction?.(TARGET, mergeWith('merge'))).toEqual({ ok: true, value: null })
    expect(sent(calls).slice(1)).toEqual([
      ['PUT', MR, { squash: false }],
      ['PUT', `${MR}/merge`, { sha: HEAD, squash: false }],
    ])
  })

  it('merge sends a squash merge with no write of its own, so GitLab sets the flag after its checks', async () => {
    // A person who may merge but not edit is not refused a squash merge GitLab would take.
    const { driver, calls } = gitlab([squashState(false, false), ok({ iid: 7, state: 'merged' })])
    expect(await driver.runAction?.(TARGET, mergeWith('squash'))).toEqual({ ok: true, value: null })
    expect(sent(calls).slice(1)).toEqual([['PUT', `${MR}/merge`, { sha: HEAD, squash: true }]])
  })

  it('flagToClear answers head-moved before clearing the flag when the head moved', async () => {
    const { driver, calls } = gitlab([squashState(true, true, false, 'newer')])
    expect(await driver.runAction?.(TARGET, mergeWith('merge'))).toMatchObject({
      ok: false,
      code: 'head-moved',
    })
    expect(calls).toHaveLength(1)
  })

  it.each([
    [409, 'SHA does not match HEAD of source branch: abc', 'head-moved'],
    [422, 'Branch cannot be merged', 'rejected'],
  ] as const)(
    'afterClearedFlag puts the flag back when GitLab refuses the merge with %i',
    async (status, message, code) => {
      const { driver, calls } = gitlab([
        squashState(true, true),
        ok({ iid: 7, squash: false }),
        http(status, { message }),
        ok({ iid: 7, squash: true }),
      ])
      const refused = await driver.runAction?.(TARGET, mergeWith('merge'))
      expect(refused).toMatchObject({ ok: false, code })
      expect(refused?.ok === false ? refused.message : '').not.toContain('stays set')
      expect(sent(calls).slice(1)).toEqual([
        ['PUT', MR, { squash: false }],
        ['PUT', `${MR}/merge`, { sha: HEAD, squash: false }],
        ['PUT', MR, { squash: true }],
      ])
    },
  )

  it('afterClearedFlag says the request keeps its commits when the flag cannot go back', async () => {
    const { driver } = gitlab([
      squashState(true, true),
      ok({ iid: 7, squash: false }),
      http(422, { message: 'Branch cannot be merged' }),
      http(403, { message: '403 Forbidden' }),
    ])
    expect(await driver.runAction?.(TARGET, mergeWith('merge'))).toEqual({
      ok: false,
      code: 'rejected',
      message: `Branch cannot be merged ${KEPT}`,
    })
  })

  it('afterClearedFlag writes nothing more after a lost merge answer, and says the flag stays', async () => {
    const { driver, calls } = gitlab([
      squashState(true, true),
      ok({ iid: 7, squash: false }),
      ranWithout('net/http: timeout awaiting response headers'),
    ])
    const lost = await driver.runAction?.(TARGET, mergeWith('merge'))
    expect(lost).toMatchObject({ ok: false, code: 'unknown' })
    expect(lost?.ok === false ? lost.message : '').toContain(KEPT)
    expect(calls).toHaveLength(3)
  })

  it('flagNotCleared merges nothing when GitLab refuses to set the flag, and says why', async () => {
    const { driver, calls } = gitlab([
      squashState(true, true),
      http(403, { message: '403 Forbidden' }),
    ])
    expect(await driver.runAction?.(TARGET, mergeWith('merge'))).toEqual({
      ok: false,
      code: 'forbidden',
      message:
        'GitLab did not set the merge request to keep its commits, so OpenWaggle did not merge it. 403 Forbidden The glab account may not do this.',
    })
    expect(calls).toHaveLength(2)
  })

  it.each([
    ['merge', true, 'This project squashes every merge'],
    ['squash', false, 'This project never squashes'],
  ] as const)(
    'fixedMethod refuses a %s the project forbids before writing anything',
    async (method, squashOnMerge, said) => {
      const { driver, calls } = gitlab([squashState(squashOnMerge, squashOnMerge, true)])
      const refused = await driver.runAction?.(TARGET, mergeWith(method))
      expect(refused).toMatchObject({ ok: false, code: 'rejected' })
      expect(refused?.ok === false ? refused.message : '').toContain(said)
      expect(calls).toHaveLength(1)
    },
  )

  it('sends the squash the fixed rule allows', async () => {
    const { driver, calls } = gitlab([squashState(false, true, true), ok({ state: 'merged' })])
    await driver.runAction?.(TARGET, mergeWith('squash'))
    expect(sent(calls).slice(1)).toEqual([['PUT', `${MR}/merge`, { sha: HEAD, squash: true }]])
  })

  it('answers head-moved when GitLab refuses the pin', async () => {
    const { driver } = gitlab([
      squashState(false, false),
      http(409, { message: 'SHA does not match HEAD of source branch: abc' }),
    ])
    expect(await driver.runAction?.(TARGET, mergeWith('merge'))).toMatchObject({
      ok: false,
      code: 'head-moved',
    })
  })

  it.each([
    [405, '405 Method Not Allowed'],
    [406, 'Branch cannot be merged'],
    [422, 'Merge request is not mergeable'],
  ])('reports a merge GitLab refuses with %i', async (status, message) => {
    const { driver } = gitlab([squashState(false, false), http(status, { message })])
    expect(await driver.runAction?.(TARGET, mergeWith('merge'))).toMatchObject({
      ok: false,
      code: 'rejected',
      message,
    })
  })

  it('refuses a rebase merge, which GitLab leaves to the project', async () => {
    const { driver, calls } = gitlab([])
    expect(await driver.runAction?.(TARGET, mergeWith('rebase'))).toMatchObject({
      ok: false,
      code: 'unsupported',
    })
    expect(calls).toHaveLength(0)
  })

  it('turns auto-merge on pinned to the head, with the flag matched first', async () => {
    const { driver, calls } = gitlab([squashState(true, true), ok({}), ok({})])
    await driver.runAction?.(TARGET, {
      action: 'enable-auto-merge',
      method: 'merge',
      expectedHeadCommit: HEAD,
    })
    expect(sent(calls).slice(1)).toEqual([
      ['PUT', MR, { squash: false }],
      [
        'PUT',
        `${MR}/merge`,
        { sha: HEAD, squash: false, auto_merge: true, merge_when_pipeline_succeeds: true },
      ],
    ])
  })
})
