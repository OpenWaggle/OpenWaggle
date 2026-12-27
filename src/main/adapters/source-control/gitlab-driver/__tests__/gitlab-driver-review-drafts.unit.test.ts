import { describe, expect, it } from 'vitest'
import type { GlabRun } from '../gitlab-api-client'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  BASE,
  fakeGlab,
  type GlabReply,
  HEAD,
  http,
  methodOf,
  ok,
  pathOf,
  PROJECT,
  ranWithout,
  TARGET,
} from './gitlab-driver-fixtures'

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const DRAFTS = `${PROJECT}/merge_requests/7/draft_notes`

const pinned = [
  ok([{ id: 31, head_commit_sha: HEAD, base_commit_sha: BASE, start_commit_sha: 'start' }]),
  ok({
    diffs: [
      {
        old_path: 'src/thing.ts',
        new_path: 'src/thing.ts',
        new_file: false,
        renamed_file: false,
        deleted_file: false,
        diff: '@@ -1,2 +1,3 @@\n a\n+b\n c\n',
      },
    ],
  }),
]

const REVIEW = {
  verdict: 'comment',
  body: 'Summary',
  expectedHeadCommit: HEAD,
  comments: [
    { path: 'src/thing.ts', line: 2, side: 'right', body: 'One' },
    { path: 'src/thing.ts', line: 3, side: 'right', body: 'Two' },
  ],
} as const

function writes(calls: ReturnType<typeof fakeGlab>['calls']) {
  return calls.slice(2).map((call) => `${methodOf(call)} ${pathOf(call).replace(DRAFTS, '')}`)
}

function messageOf(outcome: { readonly ok: boolean; readonly message?: string } | undefined) {
  return outcome?.message ?? ''
}

describe('GitLab review drafts', () => {
  it('publishes only the drafts this review saved, by id, never every pending draft', async () => {
    const { driver, calls } = gitlab([
      ...pinned,
      http(201, { id: 61 }),
      http(201, { id: 62 }),
      http(201, { id: 63 }),
      ok({}),
      ok({}),
      ok({}),
    ])
    expect(await driver.submitReview?.(TARGET, REVIEW)).toEqual({ ok: true, value: null })
    expect(writes(calls)).toEqual([
      'POST ',
      'POST ',
      'POST ',
      'PUT /61/publish',
      'PUT /62/publish',
      'PUT /63/publish',
    ])
    expect(calls.map(pathOf).some((path) => path.includes('bulk_publish'))).toBe(false)
  })

  it('removes the drafts it saved when a later draft fails, so a retry does not post them twice', async () => {
    const { driver, calls } = gitlab([
      ...pinned,
      http(201, { id: 61 }),
      http(201, { id: 62 }),
      http(422, { message: 'Note is too long' }),
      http(204, ''),
      http(204, ''),
    ])
    expect(await driver.submitReview?.(TARGET, REVIEW)).toEqual({
      ok: false,
      code: 'rejected',
      message:
        'Note is too long Nothing of this review was published; the drafts it had saved were removed.',
    })
    expect(writes(calls)).toEqual(['POST ', 'POST ', 'POST ', 'DELETE /61', 'DELETE /62'])
  })

  it('removeDrafts deletes the drafts of a large review at most four at a time', async () => {
    // Eleven drafts saved, the twelfth refused: eleven deletes, each a glab process.
    let running = 0
    let most = 0
    const posts = Array.from({ length: 11 }, (_, index) => http(201, { id: 100 + index }))
    const fake = fakeGlab([...pinned, ...posts, http(422, { message: 'Note is too long' })])
    const glab: GlabRun = async (args, options) => {
      if (methodOf({ args, input: undefined, maxBuffer: undefined }) !== 'DELETE') {
        return fake.glab(args, options)
      }
      running += 1
      most = Math.max(most, running)
      await new Promise((resolve) => {
        setTimeout(resolve, 1)
      })
      running -= 1
      return http(204, '')
    }
    const { driver } = createGitlabChangeRequests({ glab })
    const [first] = REVIEW.comments
    const more = Array.from({ length: 10 }, (_, index) => ({ ...first, body: `More ${index}` }))
    const review = { ...REVIEW, comments: [first, ...more] as const }
    expect(await driver.submitReview?.(TARGET, review)).toMatchObject({ ok: false })
    expect(most).toBe(4)
  })

  it('says a draft whose answer was lost may wait on GitLab', async () => {
    const { driver } = gitlab([
      ...pinned,
      http(201, { id: 61 }),
      ranWithout('i/o timeout'),
      http(204, ''),
    ])
    expect(messageOf(await driver.submitReview?.(TARGET, REVIEW))).toContain(
      'Nothing of this review was published; the drafts it had saved were removed. The comment GitLab did not answer for may also wait there.',
    )
  })

  it('says how many drafts wait on GitLab when a delete fails too', async () => {
    const { driver } = gitlab([
      ...pinned,
      http(201, { id: 61 }),
      http(201, { id: 62 }),
      http(422, { message: 'Note is too long' }),
      http(204, ''),
      http(403, { message: '403 Forbidden' }),
    ])
    expect(messageOf(await driver.submitReview?.(TARGET, REVIEW))).toBe(
      'Note is too long Nothing of this review was published; 1 comment waits unpublished in your pending review on GitLab.',
    )
  })

  it('removes what it did not publish when a publish fails partway, and says what went out', async () => {
    const { driver, calls } = gitlab([
      ...pinned,
      http(201, { id: 61 }),
      http(201, { id: 62 }),
      http(201, { id: 63 }),
      ok({}),
      http(429, { message: 'Retry later' }),
      http(204, ''),
      http(404, { message: '404 Not found' }),
    ])
    const failed = await driver.submitReview?.(TARGET, REVIEW)
    expect(failed).toMatchObject({ ok: false, code: 'rate-limited' })
    expect(messageOf(failed)).toContain(
      'GitLab published 1 comment of this review; the drafts it had saved were removed.',
    )
    expect(writes(calls).slice(3)).toEqual([
      'PUT /61/publish',
      'PUT /62/publish',
      'DELETE /62',
      'DELETE /63',
    ])
  })

  it('says at least, when a publish answer was lost', async () => {
    const { driver } = gitlab([
      ...pinned,
      http(201, { id: 61 }),
      http(201, { id: 62 }),
      http(201, { id: 63 }),
      ok({}),
      ranWithout('read: connection reset by peer'),
      http(404, { message: '404 Not found' }),
      http(204, ''),
    ])
    expect(messageOf(await driver.submitReview?.(TARGET, REVIEW))).toContain(
      'GitLab published at least 1 comment of this review; the drafts it had saved were removed.',
    )
  })
})
