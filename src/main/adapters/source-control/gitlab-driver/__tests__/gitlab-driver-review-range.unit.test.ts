import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { lineRangeOf } from '../gitlab-diff-line'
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
const PATH = 'src/widgets.ts'
/** `sha1('src/widgets.ts')`, the first part of each of the file's GitLab line codes. */
const PATH_HASH = '8fe3a5ceae50f712e6add558102658505b240e63'
/** The diff GitLab 19.6 sent for the file of a live range comment. */
const WIDGETS_DIFF =
  '@@ -1,3 +1,7 @@\n export function widgets() {\n   return []\n }\n+\n+export function count() {\n+  return 0\n+}\n'
const entry = (diff: string) => ({
  old_path: PATH,
  new_path: PATH,
  new_file: false,
  renamed_file: false,
  deleted_file: false,
  diff,
})
const versions = ok([
  { id: 31, head_commit_sha: HEAD, base_commit_sha: BASE, start_commit_sha: 'start' },
])
const version = ok({ diffs: [entry(WIDGETS_DIFF)] })
const ADDED_RANGE = {
  start: { line_code: `${PATH_HASH}_4_5`, type: 'new', old_line: null, new_line: 5 },
  end: { line_code: `${PATH_HASH}_4_7`, type: 'new', old_line: null, new_line: 7 },
}
/** The line code GitLab 19.6 worked out itself for the last line of that range. */
const GITLAB_LINE_CODE = `${PATH_HASH}_4_7`
/** GitLab 19.6's answer to that draft. */
const draftAnswer = http(201, {
  id: 51,
  note: 'Range over three added lines.',
  line_code: GITLAB_LINE_CODE,
  position: { new_line: 7, old_line: null, line_range: ADDED_RANGE },
})

describe('GitLab range comments', () => {
  // gitlab-driver-review.ts positionOf: `...(range === 'none' ? {} : { line_range: range })`.
  it('sends a range as the line_range GitLab keeps, its last line code the one GitLab works out', async () => {
    const { driver, calls } = gitlab([versions, version, draftAnswer, ok({})])
    const comment = {
      path: PATH,
      line: 7,
      startLine: 5,
      side: 'right',
      body: 'Three lines.',
    } as const
    const submitted = await driver.submitReview?.(TARGET, {
      verdict: 'comment',
      body: '',
      expectedHeadCommit: HEAD,
      comments: [comment],
    })
    expect(submitted).toEqual({ ok: true, value: null })
    const draft = calls[2]
    expect([methodOf(draft), pathOf(draft)]).toEqual(['POST', `${MR}/draft_notes`])
    expect(bodyOf(draft)).toEqual({
      note: 'Three lines.',
      position: {
        position_type: 'text',
        base_sha: BASE,
        start_sha: 'start',
        head_sha: HEAD,
        old_path: PATH,
        new_path: PATH,
        new_line: 7,
        line_range: ADDED_RANGE,
      },
    })
    expect(bodyOf(draft)).toMatchObject({
      position: { line_range: { end: { line_code: GITLAB_LINE_CODE } } },
    })
  })

  // gitlab-driver-review.ts publishLineComments: `if (position === null) return gitlabFailure(...)`.
  it('refuses a range the diff does not show both ends of, before writing anything', async () => {
    const { driver, calls } = gitlab([versions, version])
    const submitted = await driver.submitReview?.(TARGET, {
      verdict: 'comment',
      body: '',
      expectedHeadCommit: HEAD,
      comments: [{ path: PATH, line: 99, startLine: 5, side: 'right', body: 'x' }],
    })
    expect(submitted).toEqual({
      ok: false,
      code: 'rejected',
      message: `Lines 5 to 99 of ${PATH} are not all among the lines this version shows.`,
    })
    expect(calls.map(methodOf)).toEqual(['GET', 'GET'])
  })

  // gitlab-driver-review.ts publishLineComments: `if (inverted !== undefined) {`.
  it('refuses a range whose first line comes after its last, before any call', async () => {
    const { driver, calls } = gitlab([])
    const submitted = await driver.submitReview?.(TARGET, {
      verdict: 'comment',
      body: '',
      expectedHeadCommit: HEAD,
      comments: [{ path: PATH, line: 5, startLine: 7, side: 'right', body: 'x' }],
    })
    expect(submitted).toEqual({
      ok: false,
      code: 'rejected',
      message: `The range on ${PATH} starts at line 7, after its last line 5.`,
    })
    expect(calls).toHaveLength(0)
  })
})

describe('a range by GitLab line counters', () => {
  const MIXED = '@@ -10,4 +10,5 @@ fn\n same\n-gone\n+added\n+more\n same too\n'
  const comment = (side: 'left' | 'right', startLine: number, line: number) => ({
    path: PATH,
    side,
    startLine,
    line,
    body: 'x',
  })

  // gitlab-diff-line.ts lineRangeOf: `if (startLine === undefined || startLine === comment.line)`.
  it('sends no range for a comment on one line', async () => {
    expect(await lineRangeOf(entry(MIXED), comment('right', 11, 11))).toBe('none')
  })

  // gitlab-diff-line.ts rangeEnd: `new_line: at.type === 'old' ? null : at.newPos`.
  it('gives a removed line its old number and no new one, a context line both', async () => {
    expect(await lineRangeOf(entry(MIXED), comment('left', 10, 11))).toEqual({
      start: { line_code: `${PATH_HASH}_10_10`, type: null, old_line: 10, new_line: 10 },
      end: { line_code: `${PATH_HASH}_11_11`, type: 'old', old_line: 11, new_line: null },
    })
  })

  // gitlab-diff-line.ts diffLineAt: `const shown = side === 'right' ? type !== 'old' : type !== 'new'`.
  it('counts the right side past a removed line, as GitLab does', async () => {
    expect(await lineRangeOf(entry(MIXED), comment('right', 11, 13))).toEqual({
      start: { line_code: `${PATH_HASH}_12_11`, type: 'new', old_line: null, new_line: 11 },
      end: { line_code: `${PATH_HASH}_12_13`, type: null, old_line: 12, new_line: 13 },
    })
  })

  // gitlab-diff-line.ts lineRangeOf: `const filePath = entry.new_path === '' ? entry.old_path : entry.new_path`.
  it('hashes a renamed file by its new path, as Gitlab::Diff::File#file_path does', async () => {
    const renamed = { ...entry(MIXED), old_path: 'docs/notes.md', new_path: 'docs/guide.md' }
    /** `sha1('docs/guide.md')`. */
    const NEW_PATH_HASH = '792c5649f33953ebcf6e2bc482672e64ddd59a36'
    expect(
      await lineRangeOf(renamed, { ...comment('right', 11, 13), path: 'docs/guide.md' }),
    ).toEqual({
      start: { line_code: `${NEW_PATH_HASH}_12_11`, type: 'new', old_line: null, new_line: 11 },
      end: { line_code: `${NEW_PATH_HASH}_12_13`, type: null, old_line: 12, new_line: 13 },
    })
  })

  // gitlab-diff-line.ts diffLineAt: `const type = LINE_TYPES.get(mark) ?? null`.
  it('counts an empty line of the diff as unchanged, as GitLab parser does', async () => {
    const blank = '@@ -1,3 +1,4 @@\n first\n\n+added\n last\n'
    expect(await lineRangeOf(entry(blank), comment('right', 2, 3))).toEqual({
      start: { line_code: `${PATH_HASH}_2_2`, type: null, old_line: 2, new_line: 2 },
      end: { line_code: `${PATH_HASH}_3_3`, type: 'new', old_line: null, new_line: 3 },
    })
  })

  // gitlab-diff-line.ts diffLineAt: `if (lines.at(-1) === '') lines.pop()`.
  it('shows no line after the newline that ends the diff text', async () => {
    expect(await lineRangeOf(entry(MIXED), comment('right', 13, 14))).toBe('missing')
  })
})
