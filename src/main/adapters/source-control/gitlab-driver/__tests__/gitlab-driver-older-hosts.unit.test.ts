import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  data,
  detailNode,
  fakeGlab,
  type GlabReply,
  HOST,
  mergeRequestData,
  missingFields,
  ok,
  PROJECT,
  pathOf,
  queryOf,
  summaryNode,
  TARGET,
} from './gitlab-driver-fixtures'

/*
 * A host from GitLab 16.3, the floor, to 17.9 lacks fields the detail and permissions ask for
 * (gitlab-api-fields.ts). Before the fallback in gitlab-api-client.ts `graphql`, one missing field
 * failed the whole query, and the detail of every merge request on such a host never opened.
 */

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

/** What GitLab 17.6 answers the detail query: neither the 17.7 counts nor the 17.10 squash rule. */
const GITLAB_17_6_DETAIL = missingFields([
  ['MergeRequest', 'squashReadOnly'],
  ['MergeRequest', 'resolvableDiscussionsCount'],
  ['MergeRequest', 'resolvedDiscussionsCount'],
])

/** The detail as GitLab 17.6 answers the shorter query. */
function olderDetail(overrides: object = {}) {
  const {
    squashReadOnly: _squashReadOnly,
    resolvableDiscussionsCount: _resolvable,
    resolvedDiscussionsCount: _resolved,
    ...node
  } = detailNode()
  return {
    ...node,
    squashOnMerge: true,
    project: { squashReadOnly: true },
    discussions: {
      pageInfo: { hasNextPage: false },
      nodes: [
        { resolvable: true, resolved: false },
        { resolvable: true, resolved: true },
        { resolvable: false, resolved: false },
      ],
    },
    ...overrides,
  }
}

describe('GitLab older than 17.10', () => {
  it('gitlab-api-client.ts graphql asks again without the later fields and remembers the host', async () => {
    const { driver, calls } = gitlab([
      GITLAB_17_6_DETAIL,
      mergeRequestData(olderDetail()),
      mergeRequestData(olderDetail()),
    ])

    const first = await driver.detail(TARGET)
    const second = await driver.detail(TARGET)

    expect(first).toMatchObject({
      ok: true,
      value: {
        reviewThreadsCount: 2,
        unresolvedReviewThreadsCount: 1,
        merge: { methods: ['squash'] },
      },
    })
    expect(second).toEqual(first)
    // The host is asked once in the long form; the second read goes straight to the short one.
    expect(calls).toHaveLength(3)
    const shorter = queryOf(calls[1])
    expect(shorter).toContain('project { squashReadOnly }')
    expect(shorter).toContain('discussions(first: 100)')
    expect(shorter).not.toMatch(/squashOnMerge squashReadOnly|DiscussionsCount/u)
    expect(queryOf(calls[2])).toBe(shorter)
  })

  it('gitlab-driver-detail.ts threadCounts gives no counts when the threads run past one page', async () => {
    const { driver } = gitlab([
      GITLAB_17_6_DETAIL,
      mergeRequestData(
        olderDetail({ discussions: { pageInfo: { hasNextPage: true }, nodes: [] } }),
      ),
    ])
    expect(await driver.detail(TARGET)).toMatchObject({
      ok: true,
      value: { reviewThreadsCount: null, unresolvedReviewThreadsCount: null },
    })
  })

  it("gitlab-driver-permissions.ts offers the merge method the project's squash rule fixes", async () => {
    const { driver, calls } = gitlab([
      missingFields([['MergeRequest', 'squashReadOnly']]),
      mergeRequestData({
        state: 'opened',
        draft: false,
        squashOnMerge: false,
        project: { squashReadOnly: true },
        autoMergeEnabled: false,
        sourceBranchExists: true,
        userPermissions: {
          canMerge: true,
          canApprove: true,
          createNote: true,
          pushToSourceBranch: true,
          removeSourceBranch: true,
          updateMergeRequest: true,
        },
      }),
    ])
    expect(await driver.permissions?.(TARGET)).toMatchObject({
      ok: true,
      value: { mergeMethods: ['merge'] },
    })
    expect(queryOf(calls[1])).toContain('project { squashReadOnly }')
  })
})

describe('A fork on GitLab older than 17.10', () => {
  it('gitlab-driver-repository.ts readForkParent asks REST for the parent GraphQL cannot name', async () => {
    const { driver, calls } = gitlab([
      missingFields([['Project', 'forkedFrom']]),
      data({ project: { id: 'gid://gitlab/Project/11' } }),
      ok({
        id: 11,
        path_with_namespace: 'acme/platform/app',
        forked_from_project: { id: 3, path_with_namespace: 'upstream/group/app' },
      }),
      // A project that is no fork has no `forked_from_project` at all.
      ok({ id: 11, path_with_namespace: 'acme/platform/app' }),
    ])

    expect(await driver.forkParent?.(TARGET)).toEqual({
      ok: true,
      value: {
        found: true,
        parent: { provider: 'gitlab', host: HOST, owner: 'upstream/group', repository: 'app' },
      },
    })
    expect(await driver.forkParent?.(TARGET)).toEqual({ ok: true, value: { found: false } })
    expect(calls.map(pathOf)).toEqual(['graphql', 'graphql', PROJECT, PROJECT])
  })
})

describe('GitLab older than 16.3', () => {
  it('gitlab-api-client.ts graphql names the floor for a field 16.3 has, and does not ask again', async () => {
    // GitLab Free answered `approved` only from 16.3; 16.2 lacks it.
    const { driver, calls } = gitlab([missingFields([['MergeRequest', 'approved']])])
    expect(await driver.summary(TARGET)).toEqual({
      ok: false,
      code: 'unsupported',
      message: `OpenWaggle needs GitLab 16.3 or later for merge requests, and GitLab at ${HOST} lacks MergeRequest.approved.`,
    })
    expect(calls).toHaveLength(1)
  })

  it('olderThanFloor names the missing field 16.3 has, not the later one listed before it', async () => {
    const { driver, calls } = gitlab([
      missingFields([
        ['MergeRequest', 'squashReadOnly'],
        ['MergeRequest', 'detailedMergeStatus'],
      ]),
    ])
    expect(await driver.detail(TARGET)).toEqual({
      ok: false,
      code: 'unsupported',
      message: `OpenWaggle needs GitLab 16.3 or later for merge requests, and GitLab at ${HOST} lacks MergeRequest.detailedMergeStatus.`,
    })
    expect(calls).toHaveLength(1)
  })

  it('olderThanFloor passes the field GitLab names through gitlabText', async () => {
    const answer = missingFields([['MergeRequest', 'approved']])
    const { driver } = gitlab([
      {
        ...answer,
        stdout: answer.stdout
          .replace('"typeName":"MergeRequest"', '"typeName":"Merge glpat-abcdefghijklmnopqrstuV1"')
          .replace('"fieldName":"approved"', '"fieldName":"x?token=abcdef"'),
      },
    ])
    const refused = await driver.summary(TARGET)
    expect(refused).toMatchObject({ ok: false, code: 'unsupported' })
    const message = refused.ok ? '' : refused.message
    // A routable GitLab token runs on through `.` segments, so `.x` goes with the token.
    expect(message).toContain('lacks Merge [REDACTED_TOKEN]?token=[REDACTED].')
    expect(message).not.toContain('abcdef')
  })

  it('reads the field from the message when GitLab gives no extensions', async () => {
    const answer = missingFields([['MergeRequest', 'approved']])
    const { driver } = gitlab([
      {
        ...answer,
        stdout: answer.stdout.replace(/,"extensions":\{[^}]*\}/u, ''),
      },
      mergeRequestData(summaryNode()),
    ])
    expect(await driver.summary(TARGET)).toMatchObject({ ok: false, code: 'unsupported' })
  })
})
