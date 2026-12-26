import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { otherSideLine } from '../gitlab-driver-review'
import {
  BASE,
  bodyOf,
  fakeGlab,
  type GlabReply,
  HEAD,
  http,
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

const versions = ok([
  { id: 31, head_commit_sha: 'newer', base_commit_sha: BASE, start_commit_sha: 'start' },
  { id: 30, head_commit_sha: HEAD, base_commit_sha: BASE, start_commit_sha: 'start' },
])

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
      http(201, {}),
      http(201, {}),
      http(201, {}),
      http(204, ''),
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
      ['GET', `${MR}/versions/30`, null],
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
      ['POST', `${MR}/draft_notes/bulk_publish`, null],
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

  it('says unpublished drafts wait in the pending review when one fails', async () => {
    const { driver } = gitlab([
      versions,
      version,
      http(400, { message: 'line_code can not be blank' }),
    ])
    const failed = await driver.submitReview?.(TARGET, {
      verdict: 'comment',
      body: '',
      expectedHeadCommit: HEAD,
      comments: [{ path: 'src/thing.ts', line: 10, side: 'right', body: 'x' }],
    })
    expect(failed?.ok ? '' : failed?.message).toContain('pending review on GitLab')
  })

  it('posts a body alone as a comment, and maps a moved head on approval', async () => {
    const { driver, calls } = gitlab([
      http(201, {}),
      http(409, { message: 'SHA does not match HEAD of source branch' }),
    ])
    expect(
      await driver.submitReview?.(TARGET, {
        verdict: 'approve',
        body: 'LGTM',
        comments: [],
        expectedHeadCommit: HEAD,
      }),
    ).toMatchObject({ ok: false, code: 'head-moved' })
    expect(pathOf(calls[0])).toBe(`${MR}/notes`)
  })

  it('refuses the request-changes verdict GitLab does not take', async () => {
    const { driver, calls } = gitlab([])
    expect(
      await driver.submitReview?.(TARGET, { verdict: 'request-changes', body: 'No', comments: [] }),
    ).toMatchObject({ ok: false, code: 'unsupported' })
    expect(calls).toHaveLength(0)
  })
})
