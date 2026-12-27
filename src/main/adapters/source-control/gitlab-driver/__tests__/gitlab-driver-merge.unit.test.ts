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
  TARGET,
} from './gitlab-driver-fixtures'

/*
 * gitlab-driver-merge.ts. GitLab's merge call applies `squash` only when it is true, so before
 * `matchSquashFlag` "Create a merge commit" on a request GitLab created with its squash flag on (a
 * project that encourages squashing) landed one squashed commit.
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
function squashState(squash: boolean, squashOnMerge: boolean, squashReadOnly = false) {
  return mergeRequestData({ squash, squashOnMerge, squashReadOnly })
}

function mergeWith(method: 'merge' | 'squash' | 'rebase') {
  return { action: 'merge', method, expectedHeadCommit: HEAD } as const
}

describe('A GitLab merge', () => {
  it('matchSquashFlag clears a stored squash flag before "Create a merge commit"', async () => {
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

  it('matchSquashFlag sets the flag for a squash, and sends nothing extra when it matches', async () => {
    const { driver, calls } = gitlab([
      squashState(false, false),
      ok({ iid: 7, squash: true }),
      ok({ iid: 7, state: 'merged' }),
      squashState(true, true),
      ok({ iid: 7, state: 'merged' }),
    ])
    await driver.runAction?.(TARGET, mergeWith('squash'))
    await driver.runAction?.(TARGET, mergeWith('squash'))
    expect(sent(calls).filter(([method]) => method === 'PUT')).toEqual([
      ['PUT', MR, { squash: true }],
      ['PUT', `${MR}/merge`, { sha: HEAD, squash: true }],
      ['PUT', `${MR}/merge`, { sha: HEAD, squash: true }],
    ])
  })

  it('flagNotSet merges nothing when GitLab refuses to set the flag, and says why', async () => {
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

  it('sends the squash the fixed rule allows without setting the flag', async () => {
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
