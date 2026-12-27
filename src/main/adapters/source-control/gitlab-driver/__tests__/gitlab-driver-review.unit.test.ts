import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { otherSideLine } from '../gitlab-driver-review'
import {
  BASE,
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
} from './gitlab-driver-fixtures'

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const MR = `${PROJECT}/merge_requests/7`
const DIFF =
  '@@ -10,4 +10,5 @@ fn\n same\n-gone\n+added\n+more\n same too\n\\ No newline at end of file\n'

/** The pin is the newest version. */
const versions = ok([
  { id: 31, head_commit_sha: HEAD, base_commit_sha: BASE, start_commit_sha: 'start' },
  { id: 30, head_commit_sha: 'older', base_commit_sha: BASE, start_commit_sha: 'start' },
])

/** Commits arrived after the pin: a newer version exists. */
const movedVersions = ok([
  { id: 32, head_commit_sha: 'newer', base_commit_sha: BASE, start_commit_sha: 'start' },
  { id: 31, head_commit_sha: HEAD, base_commit_sha: BASE, start_commit_sha: 'start' },
])

const LINE_COMMENT = { path: 'src/thing.ts', line: 10, side: 'right', body: 'x' } as const

const version = ok({
  diffs: [
    {
      old_path: 'src/old.ts',
      new_path: 'src/thing.ts',
      new_file: false,
      renamed_file: true,
      deleted_file: false,
      diff: DIFF,
    },
  ],
})

describe('the other side of a commented line', () => {
  it.each([
    ['right', 10, 10],
    ['right', 11, null],
    ['right', 13, 12],
    ['left', 11, null],
    ['left', 12, 13],
    ['right', 99, null],
  ] as const)('maps %s line %i to %o', (side, line, other) => {
    expect(otherSideLine(DIFF, side, line)).toBe(other)
  })
})

describe('GitLab reviews', () => {
  it('publishes line comments as one review on the pinned version, then approves pinned', async () => {
    const { driver, calls } = gitlab([
      versions,
      version,
      http(201, { id: 51 }),
      http(201, { id: 52 }),
      http(201, { id: 53 }),
      ok({}),
      ok({}),
      ok({}),
      http(201, {}),
    ])
    const submitted = await driver.submitReview?.(TARGET, {
      verdict: 'approve',
      body: 'Nice',
      expectedHeadCommit: HEAD,
      comments: [
        { path: 'src/thing.ts', line: 13, side: 'right', body: 'Context line' },
        { path: 'src/old.ts', line: 11, side: 'left', body: 'Why remove?' },
      ],
    })
    expect(submitted).toEqual({ ok: true, value: null })
    const position = {
      position_type: 'text',
      base_sha: BASE,
      start_sha: 'start',
      head_sha: HEAD,
      old_path: 'src/old.ts',
      new_path: 'src/thing.ts',
    }
    expect(
      calls.map((call) => [
        methodOf(call),
        pathOf(call),
        call.input === undefined ? null : bodyOf(call),
      ]),
    ).toEqual([
      ['GET', `${MR}/versions?per_page=100`, null],
      ['GET', `${MR}/versions/31`, null],
      [
        'POST',
        `${MR}/draft_notes`,
        { note: 'Context line', position: { ...position, new_line: 13, old_line: 12 } },
      ],
      [
        'POST',
        `${MR}/draft_notes`,
        { note: 'Why remove?', position: { ...position, old_line: 11 } },
      ],
      ['POST', `${MR}/draft_notes`, { note: 'Nice' }],
      ['PUT', `${MR}/draft_notes/51/publish`, null],
      ['PUT', `${MR}/draft_notes/52/publish`, null],
      ['PUT', `${MR}/draft_notes/53/publish`, null],
      ['POST', `${MR}/approve`, { sha: HEAD }],
    ])
  })

  it('answers head-moved when GitLab keeps no version at the pin, before writing anything', async () => {
    const { driver, calls } = gitlab([
      ok([{ id: 31, head_commit_sha: 'newer', base_commit_sha: BASE, start_commit_sha: 's' }]),
    ])
    expect(
      await driver.submitReview?.(TARGET, {
        verdict: 'comment',
        body: '',
        expectedHeadCommit: HEAD,
        comments: [{ path: 'src/thing.ts', line: 1, side: 'right', body: 'x' }],
      }),
    ).toMatchObject({ ok: false, code: 'head-moved' })
    expect(calls).toHaveLength(1)
  })

  it('approves with line comments only while the pin is the newest version, writing nothing otherwise', async () => {
    const { driver, calls } = gitlab([movedVersions])
    expect(
      await driver.submitReview?.(TARGET, {
        verdict: 'approve',
        body: 'Nice',
        expectedHeadCommit: HEAD,
        comments: [LINE_COMMENT],
      }),
    ).toEqual({
      ok: false,
      code: 'head-moved',
      message:
        'New commits arrived since the review was written, so GitLab did not approve it and nothing was posted.',
    })
    expect(calls.map(methodOf)).toEqual(['GET'])
  })

  it('still places comments without a verdict on the version they were written on', async () => {
    const { driver, calls } = gitlab([movedVersions, version, http(201, { id: 51 }), ok({})])
    expect(
      await driver.submitReview?.(TARGET, {
        verdict: 'comment',
        body: '',
        expectedHeadCommit: HEAD,
        comments: [LINE_COMMENT],
      }),
    ).toEqual({ ok: true, value: null })
    expect(pathOf(calls[1])).toBe(`${MR}/versions/31`)
  })

  it('checks the head before a body goes out with a pinned approval', async () => {
    const { driver, calls } = gitlab([
      mergeRequestData({ diffHeadSha: HEAD }),
      http(201, {}),
      http(201, {}),
      mergeRequestData({ diffHeadSha: 'newer' }),
    ])
    const review = {
      verdict: 'approve',
      body: 'LGTM',
      comments: [],
      expectedHeadCommit: HEAD,
    } as const
    expect(await driver.submitReview?.(TARGET, review)).toEqual({ ok: true, value: null })
    expect(calls.slice(1).map((call) => [pathOf(call), bodyOf(call)])).toEqual([
      [`${MR}/notes`, { body: 'LGTM' }],
      [`${MR}/approve`, { sha: HEAD }],
    ])
    expect(await driver.submitReview?.(TARGET, review)).toMatchObject({
      ok: false,
      code: 'head-moved',
    })
    expect(calls).toHaveLength(4)
  })

  it('keeps the sha on the approval as the real pin', async () => {
    const { driver, calls } = gitlab([
      http(409, { message: 'SHA does not match HEAD of source branch' }),
    ])
    expect(
      await driver.submitReview?.(TARGET, {
        verdict: 'approve',
        body: '',
        comments: [],
        expectedHeadCommit: HEAD,
      }),
    ).toMatchObject({ ok: false, code: 'head-moved' })
    expect(pathOf(calls[0])).toBe(`${MR}/approve`)
  })

  it('approvalAfterComments says the comments went out when GitLab refuses the approval', async () => {
    // The author approving their own merge request: GitLab answers the approve 401, and the
    // comments are already published, so a retry must not post them again.
    const { driver } = gitlab([
      versions,
      version,
      http(201, { id: 51 }),
      http(201, { id: 52 }),
      ok({}),
      ok({}),
      http(401, { message: '401 Unauthorized' }),
      data({ currentUser: { username: 'mona' } }),
    ])
    const submitted = await driver.submitReview?.(TARGET, {
      verdict: 'approve',
      body: 'Nice',
      expectedHeadCommit: HEAD,
      comments: [LINE_COMMENT],
    })
    expect(submitted).toMatchObject({ ok: false, code: 'forbidden' })
    expect(submitted?.ok === false ? submitted.message : '').toMatch(
      /the account may not do it\. 2 comments were published; the approval was not recorded\.$/u,
    )
  })

  it('approvalAfterComments counts the body alone as one published comment', async () => {
    const { driver } = gitlab([
      mergeRequestData({ diffHeadSha: HEAD }),
      http(201, { id: 61 }),
      http(409, { message: 'SHA does not match HEAD of source branch' }),
    ])
    const submitted = await driver.submitReview?.(TARGET, {
      verdict: 'approve',
      body: 'Nice',
      expectedHeadCommit: HEAD,
      comments: [],
    })
    expect(submitted).toMatchObject({ ok: false, code: 'head-moved' })
    expect(submitted?.ok === false ? submitted.message : '').toMatch(
      /1 comment was published; the approval was not recorded\.$/u,
    )
  })

  it('approvalAfterComments says the approval may not be recorded when its answer was lost', async () => {
    const { driver } = gitlab([
      mergeRequestData({ diffHeadSha: HEAD }),
      http(201, { id: 61 }),
      http(502, { message: '502 Bad Gateway' }),
    ])
    const submitted = await driver.submitReview?.(TARGET, {
      verdict: 'approve',
      body: 'Nice',
      expectedHeadCommit: HEAD,
      comments: [],
    })
    expect(submitted).toMatchObject({ ok: false, code: 'unknown' })
    expect(submitted?.ok === false ? submitted.message : '').toMatch(
      /1 comment was published; the approval may not be recorded\.$/u,
    )
  })

  it('refuses the request-changes verdict GitLab does not take', async () => {
    const { driver, calls } = gitlab([])
    expect(
      await driver.submitReview?.(TARGET, { verdict: 'request-changes', body: 'No', comments: [] }),
    ).toMatchObject({ ok: false, code: 'unsupported' })
    expect(calls).toHaveLength(0)
  })
})
