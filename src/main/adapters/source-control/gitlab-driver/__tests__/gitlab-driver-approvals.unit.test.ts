import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { data, fakeGlab, type GlabReply, HEAD, HOST, TARGET } from './gitlab-driver-fixtures'

/*
 * Approvals as reviews of the activity. After the detail stopped listing an approver as a
 * requested reviewer, GitLab's approvers appeared nowhere: the window's Reviewers row and the pull
 * request tools read approvals from the activity's reviews, and gitlab-driver-activity.ts gave
 * an approval only as a timeline event.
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
}) {
  const next = input.next ?? null
  return data({
    currentUser: { username: 'mona' },
    project: {
      mergeRequest: {
        diffHeadSha: HEAD,
        updatedAt: UPDATED_AT,
        approvedBy: { nodes: input.approvers.map(actor) },
        discussions: {
          pageInfo: { hasNextPage: next !== null, endCursor: next },
          nodes: input.notes.map((entry, index) => discussion(index + 1, [entry])),
        },
      },
    },
  })
}

describe('GitLab approvals in the activity', () => {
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
})
