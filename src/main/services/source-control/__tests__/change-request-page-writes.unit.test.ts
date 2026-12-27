import type { ChangeRequestWrite } from '@shared/types/change-request-write'
import { describe, expect, it, vi } from 'vitest'
import { writeChangeRequestFromWindow } from '../change-request-page-api'
import { pageBackend } from './change-request-page-fixtures'
import { detail, fakeDriver, ok } from './change-request-service-fixtures'

/* The Pull requests page's writes (ADR 0108): candidate, confirmation texts, head pins. */

const TARGET = { url: 'https://github.com/acme/app/pull/7' }
const HEAD = 'abc1234'

function writes() {
  const driver = fakeDriver(
    {
      detail: vi.fn(async () => ok(detail({ headCommit: HEAD }))),
      replyToThread: vi.fn(async () => ok(null)),
      submitReview: vi.fn(async () => ok(null)),
      setLabels: vi.fn(async () => ok(null)),
    },
    {
      actions: ['merge', 'close', 'delete-branch'],
      threadReplies: true,
      lineComments: true,
      labels: true,
      reviewVerdicts: ['comment', 'approve'],
    },
  )
  return { driver, backend: pageBackend([driver]).backend }
}

async function candidate(
  backend: ReturnType<typeof writes>['backend'],
  write: ChangeRequestWrite,
  target = TARGET,
) {
  const answer = await writeChangeRequestFromWindow(target, write, 'candidate', backend)
  return answer.ok ? answer.value : answer
}

async function apply(
  backend: ReturnType<typeof writes>['backend'],
  write: unknown,
  target = TARGET,
) {
  const answer = await writeChangeRequestFromWindow(target, write, 'apply', backend)
  return answer.ok ? answer.value : answer
}

const MERGE: ChangeRequestWrite = { action: 'merge', method: 'squash', expectedHeadCommit: HEAD }

describe('the Pull requests page writes', () => {
  it('applies a write that needs no confirmation through the service', async () => {
    const { driver, backend } = writes()

    await expect(
      candidate(backend, { action: 'reply', threadId: 't1', body: 'Yes' }),
    ).resolves.toEqual({ status: 'ready' })
    await expect(apply(backend, { action: 'reply', threadId: 't1', body: 'Yes' })).resolves.toEqual(
      {
        status: 'done',
        detail: null,
      },
    )
    expect(driver.replyToThread).toHaveBeenCalledWith(expect.anything(), {
      threadId: 't1',
      body: 'Yes',
    })
  })

  // change-request-page-writes.ts `resultOf` answered `done` with the detail alone.
  it("passes a write's notice on to the window", async () => {
    const { driver, backend } = writes()
    const notice = 'TanStack Source holds this reply for a maintainer to review.'
    vi.mocked(driver.replyToThread)?.mockResolvedValueOnce({ ok: true, value: null, notice })

    await expect(apply(backend, { action: 'reply', threadId: 't1', body: 'Yes' })).resolves.toEqual(
      { status: 'done', detail: null, notice },
    )
  })

  it('asks to confirm a merge in words read from the request', async () => {
    const { backend } = writes()

    await expect(candidate(backend, MERGE)).resolves.toEqual({
      status: 'confirm',
      confirmation: {
        title: 'Merge pull request',
        message: 'Merge "Fix"?',
        detail: 'acme/app#7\nfix → main\n\nMethod: squash\nHead: abc1234',
        confirmLabel: 'Merge pull request',
      },
    })
    await expect(candidate(backend, { action: 'close' })).resolves.toMatchObject({
      confirmation: { title: 'Close pull request', confirmLabel: 'Close pull request' },
    })
  })

  it('merges pinned to the head the person saw', async () => {
    const { driver, backend } = writes()

    await candidate(backend, MERGE)
    await expect(apply(backend, MERGE)).resolves.toMatchObject({ status: 'done' })
    expect(driver.runAction).toHaveBeenCalledWith(expect.anything(), MERGE)
  })

  // change-request-page-writes.ts applied a merge, a close or a branch deletion it had never
  // asked to confirm.
  it('refuses a write that cannot be undone unless it asked to confirm it, once', async () => {
    const { driver, backend } = writes()
    // A request no other test confirms anything for: the Host keeps what it asked to confirm.
    const other = { url: 'https://github.com/acme/app/pull/8' }
    const unconfirmed = { status: 'failed', code: 'unknown' }

    await expect(apply(backend, { action: 'delete-branch' }, other)).resolves.toMatchObject(
      unconfirmed,
    )
    await candidate(backend, { action: 'delete-branch' }, other)
    await expect(apply(backend, { action: 'close' }, other)).resolves.toMatchObject(unconfirmed)
    await expect(apply(backend, { action: 'delete-branch' }, other)).resolves.toMatchObject({
      status: 'done',
    })
    await expect(apply(backend, { action: 'delete-branch' }, other)).resolves.toMatchObject(
      unconfirmed,
    )
    expect(driver.runAction).toHaveBeenCalledTimes(1)
  })

  it("shows a kept branch as head-moved, in the driver's words", async () => {
    const { driver, backend } = writes()
    const kept = 'The branch has commits this pull request does not have.'
    const target = { url: 'https://github.com/acme/app/pull/9' }
    if (driver.runAction === undefined) throw new Error('The fake driver runs actions.')
    vi.mocked(driver.runAction).mockResolvedValueOnce({
      ok: false,
      code: 'head-moved',
      message: kept,
    })

    await candidate(backend, { action: 'delete-branch' }, target)

    await expect(apply(backend, { action: 'delete-branch' }, target)).resolves.toEqual({
      status: 'head-moved',
      headCommit: null,
      message: kept,
    })
  })

  // change-request-page-writes.ts:125 read a close's detail from the cache for the dialog's words.
  it("reads the request fresh for each confirmation's words", async () => {
    const { driver } = writes()
    // A service that keeps its reads a minute, as the live one keeps a detail.
    const { backend } = pageBackend([driver], { ttlMs: 60_000 })

    await candidate(backend, { action: 'close' })
    await candidate(backend, { action: 'close' })

    expect(driver.detail).toHaveBeenCalledTimes(2)
  })

  it('answers head-moved with the new head and writes nothing', async () => {
    const { driver, backend } = writes()
    const moved = { ...MERGE, expectedHeadCommit: 'def5678' }

    await expect(candidate(backend, moved)).resolves.toEqual({
      status: 'head-moved',
      headCommit: HEAD,
      message:
        'New commits arrived, so this was not merged. Look at them in Commits or Code, then merge again.',
    })
    await expect(
      apply(backend, {
        action: 'submit-review',
        verdict: 'approve',
        body: 'Looks good',
        comments: [],
        expectedHeadCommit: 'def5678',
      }),
    ).resolves.toMatchObject({ status: 'head-moved', headCommit: HEAD })
    expect(driver.runAction).not.toHaveBeenCalled()
    expect(driver.submitReview).not.toHaveBeenCalled()
  })

  it('submits a review with its line comments pinned to the head', async () => {
    const { driver, backend } = writes()
    const comment = { path: 'a.ts', line: 3, side: 'right', body: 'Why?' } as const

    await apply(backend, {
      action: 'submit-review',
      verdict: 'comment',
      body: '',
      comments: [comment],
      expectedHeadCommit: HEAD,
    })

    expect(driver.submitReview).toHaveBeenCalledWith(expect.anything(), {
      verdict: 'comment',
      body: '',
      comments: [comment],
      expectedHeadCommit: HEAD,
    })
  })

  it('refuses what the host cannot do with a sentence, not an error', async () => {
    const { backend } = writes()

    await expect(
      apply(backend, { action: 'react', content: 'heart', reacted: true }),
    ).resolves.toMatchObject({ status: 'refused', code: 'unsupported' })
    await expect(candidate(backend, { ...MERGE, method: 'rebase' })).resolves.toEqual({
      status: 'refused',
      code: 'rejected',
      message: 'The provider does not support the selected rebase merge method.',
    })
  })

  it('refuses a write it cannot decode, and a head pin of no commit', async () => {
    const { backend } = writes()

    await expect(
      apply(backend, { action: 'merge', method: 'squash', expectedHeadCommit: '' }),
    ).resolves.toMatchObject({ ok: false })
    await expect(apply(backend, { action: 'everything' })).resolves.toMatchObject({ ok: false })
  })
})
