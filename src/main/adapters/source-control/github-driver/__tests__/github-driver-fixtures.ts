import type { JsonValue } from '@shared/types/json'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import {
  type FakeReply,
  fakeGithub,
  json,
  type RecordedRequest,
  TOKEN,
} from '../../github-api/__tests__/github-api-fake-server'
import { createGithubChangeRequestDriver } from '../github-change-request-driver'
import type { GithubCredential, GithubCredentialFor } from '../github-driver-context'

/* Recorded GitHub replies and a driver wired to the client's fake server. */

export const REPOSITORY: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
}

export const TARGET: ChangeRequestTarget = { repository: REPOSITORY, number: 7 }

export const HEAD = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0'

/**
 * A driver whose credential resolver hands over the fake server's token as @octo, from gh unless
 * `credential` says otherwise. `asked` keeps every credential request.
 */
export function githubDriver(
  replies: FakeReply[],
  credential: Partial<Omit<GithubCredential, 'ok' | 'token'>> = {},
) {
  const { client, requests } = fakeGithub(replies)
  const asked: Parameters<GithubCredentialFor>[0][] = []
  const credentialFor: GithubCredentialFor = async (input) => {
    asked.push(input)
    return { ok: true, token: TOKEN, account: 'octo', source: 'cli', ...credential }
  }
  const driver = createGithubChangeRequestDriver({ client, credentialFor })
  return { driver, requests, asked }
}

/** A GraphQL answer carrying `data`. */
export function data(value: unknown) {
  return () => json({ data: value })
}

/** The operation name and variables a recorded GraphQL request sent. */
export function graphqlBody(request: RecordedRequest | undefined) {
  const body: {
    readonly operationName?: string
    readonly query: string
    readonly variables: Readonly<Record<string, JsonValue>>
  } = JSON.parse(request?.body ?? '{}')
  return body
}

/** A pull request as the list-row selection answers it. */
export function summaryRow(overrides: object = {}) {
  return {
    number: 7,
    title: 'Add the thing',
    url: 'https://github.com/acme/app/pull/7',
    state: 'OPEN',
    isDraft: false,
    baseRefName: 'main',
    headRefName: 'feature/thing',
    headRefOid: HEAD,
    updatedAt: '2027-01-01T10:00:00Z',
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    reviewDecision: 'APPROVED',
    author: { login: 'mona' },
    repository: { name: 'app', owner: { login: 'acme' } },
    labels: { nodes: [{ name: 'bug', color: 'd73a4a', description: null }] },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
    ...overrides,
  }
}

export function checkRun(overrides: object = {}) {
  return {
    __typename: 'CheckRun',
    databaseId: 101,
    name: 'unit',
    status: 'COMPLETED',
    conclusion: 'SUCCESS',
    detailsUrl: 'https://github.com/acme/app/actions/runs/9/job/101',
    startedAt: '2027-01-01T09:00:00Z',
    completedAt: '2027-01-01T09:05:00Z',
    title: null,
    isRequired: true,
    checkSuite: {
      app: { slug: 'github-actions' },
      workflowRun: { databaseId: 9, workflow: { name: 'CI' } },
    },
    ...overrides,
  }
}

export function statusContext(overrides: object = {}) {
  return {
    __typename: 'StatusContext',
    context: 'license/cla',
    state: 'SUCCESS',
    targetUrl: 'https://cla.example.com/acme/app/7',
    description: 'Contributor License Agreement is signed.',
    createdAt: '2027-01-01T09:01:00Z',
    isRequired: false,
    ...overrides,
  }
}

/** A pull request as the detail selection answers it. */
export function detailRow(overrides: object = {}) {
  return {
    ...summaryRow(),
    id: 'PR_kwDOAAAB',
    body: 'It does the thing.',
    additions: 12,
    deletions: 3,
    changedFiles: 2,
    repository: {
      name: 'app',
      owner: { login: 'acme' },
      viewerPermission: 'WRITE',
      mergeCommitAllowed: false,
      squashMergeAllowed: true,
      rebaseMergeAllowed: true,
    },
    files: {
      nodes: [
        { path: 'src/thing.ts', additions: 10, deletions: 3 },
        { path: 'README.md', additions: 2, deletions: 0 },
      ],
    },
    comments: { totalCount: 4 },
    reviews: { totalCount: 2 },
    reviewThreads: { totalCount: 2, nodes: [{ isResolved: true }, { isResolved: false }] },
    reviewRequests: {
      nodes: [
        {
          requestedReviewer: { __typename: 'User', login: 'hubot', name: 'Hubot', avatarUrl: null },
        },
        {
          requestedReviewer: {
            __typename: 'Team',
            slug: 'core',
            combinedSlug: 'acme/core',
            teamName: 'Core',
            teamAvatarUrl: null,
          },
        },
      ],
    },
    autoMergeRequest: null,
    baseRef: { compare: { behindBy: 0 } },
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              state: 'SUCCESS',
              contexts: { nodes: [checkRun(), statusContext()] },
            },
          },
        },
      ],
    },
    ...overrides,
  }
}
