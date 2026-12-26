import type { ChangeRequestActionInput } from '@shared/types/change-request-driver'
import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  bodyOf,
  data,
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
  variablesOf,
} from './gitlab-driver-fixtures'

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

describe('GitLab actions', () => {
  it('merges pinned to the head the person read, squashing when asked', async () => {
    const { driver, calls } = gitlab([ok({ state: 'merged' })])
    const merged = await driver.runAction?.(TARGET, {
      action: 'merge',
      method: 'squash',
      expectedHeadCommit: HEAD,
    })
    expect(merged).toEqual({ ok: true, value: null })
    expect(sent(calls)).toEqual([['PUT', `${MR}/merge`, { sha: HEAD, squash: true }]])
  })

  it('answers head-moved when GitLab refuses the pin', async () => {
    const { driver } = gitlab([
      http(409, { message: 'SHA does not match HEAD of source branch: abc' }),
    ])
    expect(
      await driver.runAction?.(TARGET, {
        action: 'merge',
        method: 'merge',
        expectedHeadCommit: HEAD,
      }),
    ).toMatchObject({
      ok: false,
      code: 'head-moved',
    })
  })

  it.each([
    [405, '405 Method Not Allowed'],
    [406, 'Branch cannot be merged'],
    [422, 'Merge request is not mergeable'],
  ])('reports a merge GitLab refuses with %i', async (status, message) => {
    const { driver } = gitlab([http(status, { message })])
    expect(
      await driver.runAction?.(TARGET, {
        action: 'merge',
        method: 'merge',
        expectedHeadCommit: HEAD,
      }),
    ).toMatchObject({
      ok: false,
      code: 'rejected',
      message,
    })
  })

  it('refuses a rebase merge, which GitLab leaves to the project', async () => {
    const { driver, calls } = gitlab([])
    expect(
      await driver.runAction?.(TARGET, {
        action: 'merge',
        method: 'rebase',
        expectedHeadCommit: HEAD,
      }),
    ).toMatchObject({
      ok: false,
      code: 'unsupported',
    })
    expect(calls).toHaveLength(0)
  })

  it('turns auto-merge on pinned to the head, and off', async () => {
    const { driver, calls } = gitlab([ok({}), http(201, {})])
    await driver.runAction?.(TARGET, {
      action: 'enable-auto-merge',
      method: 'merge',
      expectedHeadCommit: HEAD,
    })
    await driver.runAction?.(TARGET, { action: 'disable-auto-merge' })
    expect(sent(calls)).toEqual([
      [
        'PUT',
        `${MR}/merge`,
        { sha: HEAD, squash: false, auto_merge: true, merge_when_pipeline_succeeds: true },
      ],
      ['POST', `${MR}/cancel_merge_when_pipeline_succeeds`, null],
    ])
  })

  it('closes, reopens and rebases', async () => {
    const { driver, calls } = gitlab([ok({}), ok({}), http(202, { rebase_in_progress: true })])
    const actions: ChangeRequestActionInput[] = [
      { action: 'close' },
      { action: 'reopen' },
      { action: 'update-branch', method: 'rebase' },
    ]
    for (const action of actions) {
      expect(await driver.runAction?.(TARGET, action)).toEqual({ ok: true, value: null })
    }
    expect(sent(calls)).toEqual([
      ['PUT', MR, { state_event: 'close' }],
      ['PUT', MR, { state_event: 'reopen' }],
      ['PUT', `${MR}/rebase`, null],
    ])
  })

  it('refuses to update a branch by merging the target into it', async () => {
    const { driver } = gitlab([])
    expect(
      await driver.runAction?.(TARGET, { action: 'update-branch', method: 'merge' }),
    ).toMatchObject({
      ok: false,
      code: 'unsupported',
    })
  })

  it('marks ready and draft through the draft mutation', async () => {
    const { driver, calls } = gitlab([
      data({ mergeRequestSetDraft: { errors: [] } }),
      data({ mergeRequestSetDraft: { errors: ['Not allowed'] } }),
    ])
    expect(await driver.runAction?.(TARGET, { action: 'ready' })).toEqual({ ok: true, value: null })
    expect(variablesOf(calls[0])).toEqual({
      input: { projectPath: 'acme/platform/app', iid: '7', draft: false },
    })
    expect(await driver.runAction?.(TARGET, { action: 'draft' })).toMatchObject({
      ok: false,
      code: 'rejected',
    })
  })
})

const FORK_BRANCH = 'projects/someone%2Fsub%2Fapp/repository/branches/feature%2Fthing'

function sourceOf(overrides: object = {}) {
  return mergeRequestData({
    state: 'merged',
    diffHeadSha: HEAD,
    sourceBranch: 'feature/thing',
    sourceBranchExists: true,
    sourceProject: { fullPath: 'someone/sub/app' },
    ...overrides,
  })
}

describe('GitLab delete-branch', () => {
  it('deletes the source branch in the fork it lives in when its commit is the head', async () => {
    const { driver, calls } = gitlab([sourceOf(), ok({ commit: { id: HEAD } }), http(204, '')])
    expect(await driver.runAction?.(TARGET, { action: 'delete-branch' })).toEqual({
      ok: true,
      value: null,
    })
    expect(calls.map((call) => [methodOf(call), pathOf(call)]).slice(1)).toEqual([
      ['GET', FORK_BRANCH],
      ['DELETE', FORK_BRANCH],
    ])
  })

  it.each(['opened', 'locked'])('refuses while the merge request is %s', async (state) => {
    const { driver, calls } = gitlab([sourceOf({ state })])
    expect(await driver.runAction?.(TARGET, { action: 'delete-branch' })).toEqual({
      ok: false,
      code: 'rejected',
      message: 'Close or merge the merge request before deleting its branch.',
    })
    expect(calls).toHaveLength(1)
  })

  it('answers that the branch is already deleted, from the read or from GitLab', async () => {
    const { driver, calls } = gitlab([
      sourceOf({ sourceBranchExists: false }),
      sourceOf(),
      http(404, { message: '404 Branch Not Found' }),
      sourceOf(),
      ok({ commit: { id: HEAD } }),
      http(404, { message: '404 Branch Not Found' }),
    ])
    const gone = {
      ok: false,
      code: 'not-found',
      message: "The merge request's branch is already deleted.",
    }
    expect(await driver.runAction?.(TARGET, { action: 'delete-branch' })).toEqual(gone)
    expect(await driver.runAction?.(TARGET, { action: 'delete-branch' })).toEqual(gone)
    expect(await driver.runAction?.(TARGET, { action: 'delete-branch' })).toEqual(gone)
    expect(calls).toHaveLength(6)
  })

  it('keeps a branch with commits pushed after the merge request closed', async () => {
    const { driver, calls } = gitlab([
      sourceOf({ state: 'closed' }),
      ok({ commit: { id: 'pushed-later' } }),
      sourceOf({ diffHeadSha: null }),
      ok({ commit: { id: HEAD } }),
    ])
    for (let run = 0; run < 2; run += 1) {
      expect(await driver.runAction?.(TARGET, { action: 'delete-branch' })).toMatchObject({
        ok: false,
        code: 'head-moved',
      })
    }
    expect(calls.map(methodOf)).not.toContain('DELETE')
  })
})
