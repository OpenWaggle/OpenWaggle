import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { data, fakeGlab, type GlabReply, HEAD, HOST, TARGET } from './gitlab-driver-fixtures'

/*
 * Approvals and review states as reviews of the activity. After the detail stopped listing an
 * approver, or a reviewer who had answered, as a requested reviewer, they appeared nowhere: the
 * window's Reviewers row and the pull request tools read where a reviewer stands from the
 * activity's reviews, and gitlab-driver-activity.ts gave GitLab's verdicts only as timeline events.
 */

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const UPDATED_AT = '2027-01-03T09:00:00Z'

function actor(username: string) {
  return { username, name: username.toUpperCase(), avatarUrl: null, bot: false }
}

function note(id: number, author: string, createdAt: string, action: string | null = null) {
  return {
    id: `gid://gitlab/Note/${id}`,
    body: action === null ? `Note ${id}` : `${action} this merge request`,
    system: action !== null,
    createdAt,
    lastEditedAt: null,
    url: `https://${HOST}/acme/platform/app/-/merge_requests/7#note_${id}`,
    author: actor(author),
    systemNoteMetadata: action === null ? null : { action },
    userPermissions: { adminNote: false, createNote: true },
    awardEmoji: { nodes: [] },
    position: null,
  }
}

function discussion(id: number, notes: unknown[]) {
  return {
    id: `gid://gitlab/Discussion/${id}`,
    resolvable: false,
    resolved: false,
    userPermissions: { resolveNote: false },
    notes: { pageInfo: { hasNextPage: false }, nodes: notes },
  }
}

function page(input: {
  readonly approvers: readonly string[]
  readonly notes: readonly unknown[]
  readonly next?: string | null
  readonly reviewers?: readonly (readonly [string, string])[]
}) {
  const reviewers = (input.reviewers ?? []).map(([username, reviewState]) => ({
    ...actor(username),
    mergeRequestInteraction: { reviewState },
  }))
  const next = input.next ?? null
  return data({
    currentUser: { username: 'mona' },
    project: {
      mergeRequest: {
        diffHeadSha: HEAD,
        updatedAt: UPDATED_AT,
        approvedBy: { nodes: input.approvers.map(actor) },
        reviewers: { nodes: reviewers },
        discussions: {
          pageInfo: { hasNextPage: next !== null, endCursor: next },
          nodes: input.notes.map((entry, index) => discussion(index + 1, [entry])),
        },
      },
    },
  })
}

describe('GitLab approvals and reviews in the activity', () => {
  it('gives each approver a review at their approval, in its place among the comments', async () => {
    const { driver } = gitlab([
      page({
        approvers: ['hubot'],
        notes: [
          note(1, 'mona', '2027-01-01T10:00:00Z'),
          note(2, 'hubot', '2027-01-01T11:00:00Z', 'approved'),
          note(3, 'octo', '2027-01-01T12:00:00Z'),
          note(4, 'hubot', '2027-01-01T13:00:00Z', 'commit'),
        ],
      }),
    ])
    const read = await driver.activity?.(TARGET)
    const activity = read?.ok ? read.value : null

    expect(activity?.conversation.map((entry) => entry.id)).toEqual([
      'gid://gitlab/Note/1',
      'gitlab-approval:hubot',
      'gid://gitlab/Note/3',
    ])
    expect(activity?.conversation[1]).toEqual({
      id: 'gitlab-approval:hubot',
      kind: 'review',
      author: { login: 'hubot', name: 'HUBOT', isBot: false },
      body: '',
      createdAt: '2027-01-01T11:00:00Z',
      editedAt: null,
      url: `https://${HOST}/acme/platform/app/-/merge_requests/7#note_2`,
      reviewVerdict: 'approve',
      viewerCanEdit: false,
      viewerCanReact: false,
    })
    expect(activity?.timeline.map((event) => event.id)).toEqual(['gid://gitlab/Note/4'])
  })

  it('takes the newest approval of an approver who approved again, and keeps the rest as history', async () => {
    const { driver } = gitlab([
      page({
        approvers: ['hubot'],
        notes: [
          note(1, 'hubot', '2027-01-01T10:00:00Z', 'approved'),
          note(2, 'hubot', '2027-01-01T11:00:00Z', 'unapproved'),
          note(3, 'hubot', '2027-01-01T12:00:00Z', 'approved'),
        ],
      }),
    ])
    const read = await driver.activity?.(TARGET)
    const activity = read?.ok ? read.value : null

    expect(activity?.conversation).toMatchObject([
      { id: 'gitlab-approval:hubot', createdAt: '2027-01-01T12:00:00Z' },
    ])
    expect(activity?.timeline.map((event) => event.id)).toEqual([
      'gid://gitlab/Note/1',
      'gid://gitlab/Note/2',
    ])
  })

  it('leaves no review for a revoked approval', async () => {
    const { driver } = gitlab([
      page({
        approvers: [],
        notes: [
          note(1, 'octo', '2027-01-01T10:00:00Z', 'approved'),
          note(2, 'octo', '2027-01-01T11:00:00Z', 'unapproved'),
        ],
      }),
    ])
    const read = await driver.activity?.(TARGET)
    const activity = read?.ok ? read.value : null

    expect(activity?.conversation).toEqual([])
    expect(activity?.timeline).toHaveLength(2)
  })

  it('finds an approval on a later page, and places one without a note at the last update', async () => {
    const { driver } = gitlab([
      page({ approvers: ['hubot', 'octo'], notes: [], next: 'c1' }),
      page({
        approvers: ['hubot', 'octo'],
        notes: [note(4, 'hubot', '2027-01-02T10:00:00Z', 'approved')],
      }),
    ])
    const read = await driver.activity?.(TARGET)
    const activity = read?.ok ? read.value : null

    expect(activity?.conversation).toMatchObject([
      { id: 'gitlab-approval:hubot', createdAt: '2027-01-02T10:00:00Z' },
      { id: 'gitlab-approval:octo', createdAt: UPDATED_AT, url: null },
    ])
  })

  it('sends no reaction or edit of an approval to GitLab, and says why', async () => {
    const { driver, calls } = gitlab([])
    const refusal = {
      ok: false,
      code: 'invalid-target',
      message: 'A GitLab approval cannot be edited or reacted to.',
    }
    const id = 'gitlab-approval:hubot'

    expect(
      await driver.setReaction?.(TARGET, { subjectId: id, content: 'heart', reacted: true }),
    ).toEqual(refusal)
    expect(
      await driver.updateComment?.(TARGET, { commentId: id, kind: 'review', body: 'x' }),
    ).toEqual(refusal)
    expect(calls).toHaveLength(0)
  })

  it('gives a change request and a review without approval their verdicts, at their notes', async () => {
    const { driver } = gitlab([
      page({
        approvers: [],
        reviewers: [
          ['hubot', 'REQUESTED_CHANGES'],
          ['octo', 'REVIEWED'],
          ['review-bot', 'UNREVIEWED'],
        ],
        notes: [
          note(1, 'review-bot', '2027-01-01T09:00:00Z', 'requested_changes'),
          note(2, 'hubot', '2027-01-01T10:00:00Z', 'requested_changes'),
          note(3, 'hubot', '2027-01-01T11:00:00Z', 'reviewed'),
          note(4, 'octo', '2027-01-01T12:00:00Z', 'reviewed'),
        ],
      }),
    ])
    const read = await driver.activity?.(TARGET)
    const activity = read?.ok ? read.value : null

    // review-bot was asked again after its change request: the detail lists it as requested.
    expect(activity?.conversation).toMatchObject([
      {
        id: 'gitlab-changes-requested:hubot',
        kind: 'review',
        author: { login: 'hubot' },
        reviewVerdict: 'request-changes',
        createdAt: '2027-01-01T10:00:00Z',
        url: `https://${HOST}/acme/platform/app/-/merge_requests/7#note_2`,
        viewerCanEdit: false,
        viewerCanReact: false,
      },
      {
        id: 'gitlab-reviewed:octo',
        reviewVerdict: 'comment',
        createdAt: '2027-01-01T12:00:00Z',
        url: `https://${HOST}/acme/platform/app/-/merge_requests/7#note_4`,
      },
    ])
    expect(activity?.conversation).toHaveLength(2)
    // The change request replaces its note; "left review comments" stays, the review has no text.
    expect(activity?.timeline.map((event) => event.id)).toEqual([
      'gid://gitlab/Note/1',
      'gid://gitlab/Note/3',
      'gid://gitlab/Note/4',
    ])
  })

  it('places a review state without its note at the last update, and an approver once', async () => {
    const { driver } = gitlab([
      page({
        approvers: ['mona'],
        reviewers: [
          ['mona', 'REVIEWED'],
          ['hubot', 'REQUESTED_CHANGES'],
          ['octo', 'REVIEWED'],
        ],
        notes: [],
      }),
    ])
    const read = await driver.activity?.(TARGET)
    const activity = read?.ok ? read.value : null

    expect(activity?.conversation).toMatchObject([
      { id: 'gitlab-approval:mona', reviewVerdict: 'approve', createdAt: UPDATED_AT },
      { id: 'gitlab-changes-requested:hubot', createdAt: UPDATED_AT, url: null },
      { id: 'gitlab-reviewed:octo', createdAt: UPDATED_AT, url: null },
    ])
    expect(activity?.conversation).toHaveLength(3)
  })

  it.each([
    ['gitlab-changes-requested:hubot', 'A GitLab change request cannot be edited or reacted to.'],
    ['gitlab-reviewed:octo', 'A GitLab review cannot be edited or reacted to.'],
  ])('sends no reaction or edit of %s to GitLab', async (id, message) => {
    const { driver, calls } = gitlab([])
    const refusal = { ok: false, code: 'invalid-target', message }

    expect(
      await driver.setReaction?.(TARGET, { subjectId: id, content: 'heart', reacted: true }),
    ).toEqual(refusal)
    expect(
      await driver.updateComment?.(TARGET, { commentId: id, kind: 'review', body: 'x' }),
    ).toEqual(refusal)
    expect(calls).toHaveLength(0)
  })
})
