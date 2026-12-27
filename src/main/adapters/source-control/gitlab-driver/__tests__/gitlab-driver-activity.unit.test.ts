import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  data,
  fakeGlab,
  type GlabReply,
  HEAD,
  HOST,
  TARGET,
  variablesOf,
  queryOf,
} from './gitlab-driver-fixtures'

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

function note(id: number, overrides: object = {}) {
  return {
    id: `gid://gitlab/Note/${id}`,
    body: `Note ${id}`,
    system: false,
    createdAt: '2027-01-01T10:00:00Z',
    lastEditedAt: '2027-01-01T10:00:00Z',
    url: `https://${HOST}/acme/platform/app/-/merge_requests/7#note_${id}`,
    author: { username: 'mona', name: 'Mona Lisa', avatarUrl: null, bot: false },
    systemNoteMetadata: null,
    userPermissions: { adminNote: true, createNote: true, resolveNote: true },
    awardEmoji: { nodes: [] },
    position: null,
    ...overrides,
  }
}

function discussion(id: string, notes: unknown[], overrides: object = {}) {
  return {
    id: `gid://gitlab/Discussion/${id}`,
    resolvable: false,
    resolved: false,
    notes: { pageInfo: { hasNextPage: false }, nodes: notes },
    ...overrides,
  }
}

function page(discussions: unknown[], next: string | null = null, viewer: string | null = 'mona') {
  return data({
    currentUser: viewer === null ? null : { username: viewer },
    project: {
      mergeRequest: {
        diffHeadSha: HEAD,
        updatedAt: '2027-01-02T10:00:00Z',
        approvedBy: { nodes: [] },
        reviewers: { nodes: [] },
        discussions: {
          pageInfo: { hasNextPage: next !== null, endCursor: next },
          nodes: discussions,
        },
      },
    },
  })
}

const position = (headSha: string, overrides: object = {}) => ({
  newPath: 'src/thing.ts',
  oldPath: 'src/thing.ts',
  newLine: 12,
  oldLine: null,
  diffRefs: { headSha },
  ...overrides,
})

describe('GitLab activity', () => {
  it('maps comments, diff threads, overview threads and system notes', async () => {
    const { driver } = gitlab([
      page([
        discussion('c1', [
          note(1, {
            lastEditedAt: '2027-01-01T11:00:00Z',
            awardEmoji: {
              nodes: [
                { name: 'thumbsup', user: { username: 'mona' } },
                { name: 'thumbsup', user: { username: 'hubot' } },
                { name: 'party_parrot', user: { username: 'hubot' } },
              ],
            },
          }),
        ]),
        discussion(
          't1',
          [
            note(2, { position: position(HEAD) }),
            note(3, { userPermissions: { adminNote: false, createNote: true, resolveNote: true } }),
          ],
          {
            resolvable: true,
            resolved: true,
          },
        ),
        discussion('t2', [note(4, { position: position('0ld', { newLine: null, oldLine: 3 }) })], {
          resolvable: true,
        }),
        discussion(
          't3',
          [note(5, { userPermissions: { adminNote: true, createNote: true, resolveNote: false } })],
          { resolvable: true },
        ),
        discussion('s1', [
          note(6, {
            system: true,
            body: 'added 2 commits\n\n<ul><li>abc</li></ul>',
            systemNoteMetadata: { action: 'commit' },
          }),
        ]),
        discussion('s2', [
          note(7, {
            system: true,
            body: 'marked this merge request as **draft**',
            systemNoteMetadata: { action: 'title' },
          }),
        ]),
        discussion('s3', [
          note(8, {
            system: true,
            body: 'changed target branch from `a` to `b`',
            systemNoteMetadata: { action: 'branch' },
          }),
        ]),
        discussion('s4', [
          note(9, {
            system: true,
            body: 'approved this merge request',
            systemNoteMetadata: { action: 'approved' },
          }),
        ]),
      ]),
    ])
    const activity = await driver.activity?.(TARGET)
    expect(activity).toMatchObject({ ok: true, value: { truncated: false } })
    if (!activity?.ok) return
    expect(activity.value.conversation).toEqual([
      {
        id: 'gid://gitlab/Note/1',
        kind: 'comment',
        author: { login: 'mona', name: 'Mona Lisa', isBot: false },
        body: 'Note 1',
        createdAt: '2027-01-01T10:00:00Z',
        editedAt: '2027-01-01T11:00:00Z',
        url: `https://${HOST}/acme/platform/app/-/merge_requests/7#note_1`,
        reactions: [{ content: 'thumbs-up', count: 2, viewerReacted: true }],
        viewerCanEdit: true,
      },
    ])
    expect(activity.value.reviewThreads).toMatchObject([
      {
        id: 'gid://gitlab/Discussion/t1',
        path: 'src/thing.ts',
        line: 12,
        side: 'right',
        resolved: true,
        outdated: false,
        viewerCanResolve: true,
        viewerCanReply: true,
        comments: [
          { id: 'gid://gitlab/Note/2', kind: 'review-comment', editedAt: null },
          { id: 'gid://gitlab/Note/3', viewerCanEdit: false },
        ],
      },
      { id: 'gid://gitlab/Discussion/t2', line: 3, side: 'left', outdated: true },
      { id: 'gid://gitlab/Discussion/t3', path: null, line: null, viewerCanResolve: false },
    ])
    expect(activity.value.timeline.map((event) => [event.kind, event.text])).toEqual([
      ['committed', 'added 2 commits'],
      ['draft', 'marked this merge request as **draft**'],
      ['base-changed', 'changed target branch from `a` to `b`'],
      ['other', 'approved this merge request'],
    ])
  })

  it('reads every page of discussions and keeps an id GitLab repeats once', async () => {
    const { driver, calls } = gitlab([
      page([discussion('c1', [note(1)])], 'cursor-2'),
      page([discussion('c1', [note(1)]), discussion('c2', [note(2)])]),
    ])
    const activity = await driver.activity?.(TARGET)
    expect(variablesOf(calls[1])).toMatchObject({ after: 'cursor-2', first: 100, iid: '7' })
    expect(activity).toMatchObject({
      ok: true,
      value: {
        conversation: [{ id: 'gid://gitlab/Note/1' }, { id: 'gid://gitlab/Note/2' }],
        truncated: true,
      },
    })
  })

  it('stops after five pages and says the answer is truncated', async () => {
    const replies = [1, 2, 3, 4, 5].map((n) => page([discussion(`c${n}`, [note(n)])], `after-${n}`))
    const { driver, calls } = gitlab(replies)
    expect(await driver.activity?.(TARGET)).toMatchObject({ ok: true, value: { truncated: true } })
    expect(calls).toHaveLength(5)
  })

  it('marks a thread with more notes than one page truncated', async () => {
    const { driver } = gitlab([
      page([
        discussion('t1', [note(1, { position: position(HEAD) })], {
          resolvable: true,
          notes: {
            pageInfo: { hasNextPage: true },
            nodes: [note(1, { position: position(HEAD) })],
          },
        }),
      ]),
    ])
    expect(await driver.activity?.(TARGET)).toMatchObject({
      ok: true,
      value: { truncated: true, reviewThreads: [{ truncated: true }] },
    })
  })

  it("gitlab-driver-activity-map.ts toThread takes the right to resolve from the thread's first note", async () => {
    // A thread's own `userPermissions` came in GitLab 17.11; asking it failed every Conversation
    // on GitLab 16.3 to 17.10. GitLab resolves a thread for whoever may resolve its first note.
    const may = { adminNote: false, createNote: true, resolveNote: true }
    const { driver, calls } = gitlab([
      page([
        discussion('t1', [note(1, { userPermissions: may }), note(2)], { resolvable: true }),
        discussion('t2', [note(3, { userPermissions: { ...may, resolveNote: false } })], {
          resolvable: true,
        }),
      ]),
    ])
    expect(await driver.activity?.(TARGET)).toMatchObject({
      ok: true,
      value: { reviewThreads: [{ viewerCanResolve: true }, { viewerCanResolve: false }] },
    })
    expect(queryOf(calls[0])).not.toMatch(/resolved\s+userPermissions/u)
  })

  it('systemLine gives a title change as plain text in both forms GitLab writes', async () => {
    // GitLab 16.3 to 17.10 write Markdown with inline-diff markers, 17.11 HTML in a <div>, 18.0
    // and later HTML in a <p> (SystemNotes::IssuablesService#change_title at each tag).
    const markdown = 'changed title from **Fix {-the-} bug** to **Fix {+a+} bug**'
    const html =
      '<p>changed title from <code class="idiff">Fix <span class="idiff left right deletion">&lt;the&gt;</span> bug</code> to <code class="idiff">Fix &amp; ship</code></p>'
    const title = { system: true, systemNoteMetadata: { action: 'title' } }
    const { driver } = gitlab([
      page([
        discussion('s1', [note(1, { ...title, body: markdown })]),
        discussion('s2', [note(2, { ...title, body: html })]),
        discussion('s3', [
          note(3, { ...title, body: html.replace('<p>', '<div>').replace('</p>', '</div>') }),
        ]),
      ]),
    ])
    expect(await driver.activity?.(TARGET)).toMatchObject({
      ok: true,
      value: {
        timeline: [
          { kind: 'renamed', text: 'changed title from "Fix the bug" to "Fix a bug"' },
          { kind: 'renamed', text: 'changed title from "Fix <the> bug" to "Fix & ship"' },
          { kind: 'renamed', text: 'changed title from "Fix <the> bug" to "Fix & ship"' },
        ],
      },
    })
  })

  it("toEntry leaves GitLab's own notes out of a diff thread", async () => {
    // Live on gitlab.com: "changed this line in version 7 of the diff", action `outdated`, by
    // whoever pushed, with one DiffNote id in several threads.
    const outdated = {
      id: 'gid://gitlab/DiffNote/45401076',
      system: true,
      body: 'changed this line in [version 7 of the diff](/acme/platform/app/-/merge_requests/7/diffs?diff_id=9&start_sha=s#a_12)',
      systemNoteMetadata: { action: 'outdated' },
      position: position('old'),
    }
    const comment = (id: number) =>
      note(id, { id: `gid://gitlab/DiffNote/${id}`, position: position('old') })
    const { driver } = gitlab([
      page([
        discussion('d1', [comment(1), note(9, outdated)], { resolvable: true }),
        discussion('d2', [comment(2), note(9, outdated)], { resolvable: true }),
      ]),
    ])
    const read = await driver.activity?.(TARGET)
    const threads = read?.ok === true ? read.value.reviewThreads : []
    expect(threads.map((thread) => thread.comments.map((entry) => entry.id))).toEqual([
      ['gid://gitlab/DiffNote/1'],
      ['gid://gitlab/DiffNote/2'],
    ])
  })

  it("toComment drops a note's url that is not https", async () => {
    const { driver } = gitlab([page([discussion('c1', [note(1, { url: 'javascript:alert(1)' })])])])
    expect(await driver.activity?.(TARGET)).toMatchObject({
      ok: true,
      value: { conversation: [{ url: null }] },
    })
  })

  it('answers a missing merge request on any page', async () => {
    const { driver } = gitlab([data({ currentUser: null, project: { mergeRequest: null } })])
    expect(await driver.activity?.(TARGET)).toMatchObject({ ok: false, code: 'no-change-request' })
  })
})
