import { describe, expect, it } from 'vitest'
import { TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES } from '../tanstack-source-change-request-driver'
import {
  bodyOf,
  HEAD,
  json,
  pathOf,
  refusal,
  reply,
  REPOSITORY,
  TARGET,
} from './source-fake-server'
import { checkRuns, files, mergeChecks, pull, pullRow, sourceDriver } from './source-replies'

/* Write routes and bodies come from Source's API reference; no write went to a real host. */

/** Source's refusal of a create whose head's request is open, as the live host answered it. */
const alreadyTracked = () =>
  json(
    { error: 'Pull request #7 already tracks feature/thing → main', existing: 7 },
    { status: 422 },
  )

const OTHER = 'c0c1c2c3c4c5c6c7c8c9c0c1c2c3c4c5c6c7c8c9'

/** What a detail read after a write answers. */
const DETAIL_READS = [reply(pull()), reply(checkRuns()), reply(mergeChecks()), reply(files())]

describe('TanStack Source actions and create', () => {
  it('merges pinned to the head it read, and answers the request as Source left it', async () => {
    const { driver, requests } = sourceDriver([
      reply(pull()),
      reply({ merged: true, sha: OTHER }),
      ...DETAIL_READS,
    ])

    const outcome = await driver.runAction?.(TARGET, {
      action: 'merge',
      method: 'squash',
      expectedHeadCommit: HEAD,
    })

    expect(outcome).toMatchObject({ ok: true, value: { number: 7 } })
    expect([requests[1]?.method, pathOf(requests[1]), bodyOf(requests[1])]).toEqual([
      'PUT',
      '/repos/acme/app/pulls/7/merge',
      { merge_method: 'squash', sha: HEAD },
    ])
  })

  it('refuses a merge whose head moved, before or during the call', async () => {
    const before = sourceDriver([reply(pull({ headSha: OTHER }))])
    expect(
      await before.driver.runAction?.(TARGET, {
        action: 'merge',
        method: 'merge',
        expectedHeadCommit: HEAD,
      }),
    ).toMatchObject({
      ok: false,
      code: 'head-moved',
    })
    expect(before.requests).toHaveLength(1)

    const during = sourceDriver([reply(pull()), refusal(409, 'Head moved')])
    expect(
      await during.driver.runAction?.(TARGET, {
        action: 'merge',
        method: 'merge',
        expectedHeadCommit: HEAD,
      }),
    ).toMatchObject({
      ok: false,
      code: 'head-moved',
    })
  })

  it('answers success with no detail when the read after an action fails', async () => {
    const { driver } = sourceDriver([reply({ draft: false }), refusal(500, 'busy')])

    expect(await driver.runAction?.(TARGET, { action: 'ready' })).toEqual({
      ok: true,
      value: null,
      account: 'mona',
    })
  })

  it.each([
    [{ action: 'draft' } as const, 'DELETE', '/repos/acme/app/pulls/7/ready', null],
    [{ action: 'close' } as const, 'PATCH', '/repos/acme/app/pulls/7', { state: 'closed' }],
    [{ action: 'reopen' } as const, 'PATCH', '/repos/acme/app/pulls/7', { state: 'open' }],
    [
      { action: 'disable-auto-merge' } as const,
      'DELETE',
      '/repos/acme/app/pulls/7/auto-merge',
      null,
    ],
  ])('sends %o as %s %s', async (input, method, path, body) => {
    const { driver, requests } = sourceDriver([reply({}), ...DETAIL_READS])

    await driver.runAction?.(TARGET, input)

    expect([requests[0]?.method, pathOf(requests[0]), bodyOf(requests[0])]).toEqual([
      method,
      path,
      body,
    ])
  })

  it('updates the branch by rebase, pinned to the head it read, and reads a conflict as a refusal', async () => {
    const { driver, requests } = sourceDriver([
      reply(pull()),
      refusal(409, 'The branches conflict'),
    ])

    expect(
      await driver.runAction?.(TARGET, { action: 'update-branch', method: 'rebase' }),
    ).toMatchObject({
      ok: false,
      code: 'rejected',
      message: expect.stringContaining('The branches conflict'),
    })
    expect(bodyOf(requests[1])).toEqual({ rebase: true, sha: HEAD })
  })

  it('declares turning auto-merge off but not on, and no branch deletion, and refuses those', async () => {
    const { driver, requests } = sourceDriver([])

    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES.actions).toEqual([
      'merge',
      'ready',
      'draft',
      'close',
      'reopen',
      'update-branch',
      'disable-auto-merge',
    ])
    expect(
      await driver.runAction?.(TARGET, {
        action: 'enable-auto-merge',
        method: 'squash',
        expectedHeadCommit: HEAD,
      }),
    ).toMatchObject({ ok: false, code: 'unsupported' })
    expect(await driver.runAction?.(TARGET, { action: 'delete-branch' })).toMatchObject({
      ok: false,
      code: 'unsupported',
    })
    expect(requests).toHaveLength(0)
    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES.diffAtCommit).toBe(false)
    expect(driver.diffFilesAtCommit).toBeUndefined()
    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES.reactions).toBe(false)
    expect(driver.setReaction).toBeUndefined()
    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES.viewedFilesOnHost).toBe(false)
    expect(driver.viewedFiles).toBeUndefined()
  })

  it('creates a draft against the default branch and reads it back', async () => {
    const { driver, requests } = sourceDriver([
      reply({ defaultBranch: 'main' }),
      reply(pull({ number: 8, draft: true })),
      reply(pull({ number: 8, draft: true })),
      reply([]),
      reply(mergeChecks()),
    ])

    const outcome = await driver.create?.(
      { repository: REPOSITORY },
      { headRef: 'feature/thing', title: 'Add it', body: 'Why', draft: true },
    )

    expect(outcome).toMatchObject({ ok: true, value: { number: 8, state: 'draft' } })
    expect([requests[1]?.method, pathOf(requests[1]), bodyOf(requests[1])]).toEqual([
      'POST',
      '/repos/acme/app/pulls',
      { title: 'Add it', head: 'feature/thing', base: 'main', body: 'Why', draft: true },
    ])
  })

  // source-driver-create.ts matched invented words ("already exists"); Source's own, read live on
  // 27 Dec 2026, say the request "already tracks" the head and base, and it answered a refusal.
  it('answers the open request of the head, as already open, when a create is refused because it exists', async () => {
    const { driver } = sourceDriver([
      alreadyTracked,
      reply({ items: [pullRow({ head: 'feature/thing', githubHeadLabel: null })], next: null }),
    ])

    const outcome = await driver.create?.(
      { repository: REPOSITORY },
      { headRef: 'feature/thing', baseRef: 'main', title: 'Add it' },
    )

    expect(outcome).toMatchObject({
      ok: true,
      value: { number: 7, headRef: 'feature/thing' },
      notice: '#7 was already open for this branch, so no new one was opened.',
    })
  })

  // source-driver-create.ts `existingRequest` answered a draft asked for with an open request found,
  // and the notice did not say it was not a draft.
  it('says the request already open is not a draft when a draft was asked for', async () => {
    const { driver } = sourceDriver([
      alreadyTracked,
      reply({ items: [pullRow({ head: 'feature/thing', githubHeadLabel: null })], next: null }),
    ])

    const outcome = await driver.create?.(
      { repository: REPOSITORY },
      { headRef: 'feature/thing', baseRef: 'main', title: 'Add it', draft: true },
    )

    expect(outcome).toMatchObject({
      ok: true,
      value: { number: 7, state: 'open' },
      notice:
        '#7 was already open for this branch, so no new one was opened. It is open for review, not a draft.',
    })
  })

  // source-driver-create.ts `existingRequest` answered any `rejected` with the head's open request.
  it("keeps a refusal that does not say the request exists, though the head's request is open", async () => {
    const { driver, requests } = sourceDriver([
      refusal(422, 'The title is empty'),
      reply({ items: [pullRow({ head: 'feature/thing', githubHeadLabel: null })], next: null }),
    ])

    const outcome = await driver.create?.(
      { repository: REPOSITORY },
      { headRef: 'feature/thing', baseRef: 'main', title: '' },
    )

    expect(outcome).toMatchObject({ ok: false, code: 'rejected' })
    expect(requests).toHaveLength(1)
  })

  it('refuses a head in a fork before sending anything', async () => {
    const { driver, requests } = sourceDriver([])

    expect(
      await driver.create?.(
        { repository: REPOSITORY },
        { headRef: 'x', headOwner: 'someone', title: 'From a fork' },
      ),
    ).toMatchObject({ ok: false, code: 'unsupported' })
    expect(requests).toHaveLength(0)
  })
})
