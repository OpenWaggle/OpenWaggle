import type { IssueComment, IssueTarget } from '@shared/types/issue-tracker'
import type { IssueHostListInput, IssueListInput } from '../../../ports/issue-tracker-driver'
import { driverFailure, pageSize } from '../change-request-driver-support'
import { type GithubSession, ok, repoVariables } from './github-driver-context'
import { repositoryNotVisible } from './github-driver-failure'
import { PAGE_INFO } from './github-driver-schemas'
import { FixedByReply, mapFixedBy } from './github-issue-driver-fixed-by'
import {
  buildSearchQuery,
  CommentsReply,
  DetailReply,
  mapAuthor,
  mapReactions,
  mapSummary,
  PermissionsReply,
  RepoListReply,
  SearchReply,
  STATES_FOR,
  SUMMARY_SELECTION,
} from './github-issue-driver-mappers'

const MAX_COMMENTS_PAGE = 50

function repoTarget(target: {
  readonly host: string
  readonly owner: string
  readonly repository: string
}) {
  return {
    provider: 'github' as const,
    host: target.host,
    owner: target.owner,
    repository: target.repository,
  }
}

function buildRepoFilterBy(filters: IssueListInput['filters']) {
  if (filters === undefined) return null
  const labels = filters.labels && filters.labels.length > 0 ? [...filters.labels] : null
  const createdBy = filters.author || null
  const assignee = filters.assignee || null
  if (labels === null && createdBy === null && assignee === null) return null
  return {
    ...(labels === null ? {} : { labels }),
    ...(createdBy === null ? {} : { createdBy }),
    ...(assignee === null ? {} : { assignee }),
  }
}

export async function readGithubRepoIssues(session: GithubSession, input: IssueListInput) {
  const repoFull = `${input.target.owner}/${input.target.repository}`
  if (input.filters?.search) {
    return readGithubHostIssues(session, {
      target: { tracker: 'github', host: input.target.host },
      involvement: 'all',
      state: input.state,
      limit: input.limit,
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      filters: { ...input.filters, repositories: [repoFull] },
    })
  }
  const repo = repoTarget(input.target)
  const filterBy = buildRepoFilterBy(input.filters)
  const reply = await session.query({
    name: 'RepositoryIssues',
    query: `query RepositoryIssues($owner: String!, $name: String!, $states: [IssueState!], $filterBy: IssueFilters, $first: Int!, $after: String) {
      repository(owner: $owner, name: $name) {
        issues(states: $states, filterBy: $filterBy, first: $first, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
          ${PAGE_INFO}
          nodes { ${SUMMARY_SELECTION} }
        }
      }
    }`,
    variables: {
      ...repoVariables(repo),
      states: [...STATES_FOR[input.state]],
      filterBy,
      first: pageSize(input.limit),
      after: input.cursor ?? null,
    },
    schema: RepoListReply,
  })
  if (!reply.ok) return reply
  if (reply.value.repository === null) return repositoryNotVisible(session.credential, repo)
  const items = (reply.value.repository.issues.nodes ?? []).flatMap((node) =>
    node === null ? [] : [mapSummary(session.host, repoFull, node)],
  )
  const { pageInfo } = reply.value.repository.issues
  return ok({
    items,
    nextCursor: pageInfo.hasNextPage ? pageInfo.endCursor : null,
  })
}

export async function readGithubHostIssues(session: GithubSession, input: IssueHostListInput) {
  const q = buildSearchQuery(input.involvement, input.state, input.filters)
  const reply = await session.query({
    name: 'SearchIssues',
    query: `query SearchIssues($q: String!, $first: Int!, $after: String) {
      search(query: $q, type: ISSUE, first: $first, after: $after) {
        ${PAGE_INFO}
        nodes { __typename ... on Issue { repository { nameWithOwner } ${SUMMARY_SELECTION} } }
      }
    }`,
    variables: { q, first: pageSize(input.limit), after: input.cursor ?? null },
    schema: SearchReply,
  })
  if (!reply.ok) return reply
  const items = (reply.value.search.nodes ?? []).flatMap((node) => {
    if (node === null || !('number' in node)) return []
    return [mapSummary(session.host, '', node)]
  })
  const { pageInfo } = reply.value.search
  return ok({
    items,
    nextCursor: pageInfo.hasNextPage ? pageInfo.endCursor : null,
  })
}

/**
 * The pull requests the host says will close the issue. A separate query because an older GitHub
 * Enterprise Server lacks the field and GraphQL refuses the whole document for an unknown one:
 * any failure answers an empty list, never a failed detail.
 */
async function readGithubIssueFixedBy(session: GithubSession, target: IssueTarget) {
  try {
    return await queryGithubIssueFixedBy(session, target)
  } catch {
    // Started beside the detail read and maybe never awaited: a throw must not escape.
    return []
  }
}

async function queryGithubIssueFixedBy(session: GithubSession, target: IssueTarget) {
  const reply = await session.query({
    name: 'IssueFixedBy',
    query: `query IssueFixedBy($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) {
          closedByPullRequestsReferences(first: 5, includeClosedPrs: true) {
            nodes { url number title state isDraft merged }
          }
        }
      }
    }`,
    variables: { ...repoVariables(repoTarget(target)), number: target.number },
    schema: FixedByReply,
  })
  return reply.ok ? mapFixedBy(reply.value) : []
}

export async function readGithubIssueDetail(session: GithubSession, target: IssueTarget) {
  const repo = repoTarget(target)
  // Started with the detail read, so the two round trips overlap; it never rejects or fails the detail.
  // A background read (the issue watch's, every two minutes) does not ask: it never shows the link.
  const fixedByRead =
    target.background === true ? Promise.resolve([]) : readGithubIssueFixedBy(session, target)
  const reply = await session.query({
    name: 'IssueDetail',
    query: `query IssueDetail($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) {
          ${SUMMARY_SELECTION}
          body locked
          reactionGroups { content viewerHasReacted reactors { totalCount } }
        }
      }
    }`,
    variables: { ...repoVariables(repo), number: target.number },
    schema: DetailReply,
  })
  if (!reply.ok) return reply
  if (reply.value.repository === null) return repositoryNotVisible(session.credential, repo)
  const issue = reply.value.repository.issue
  if (issue === null) {
    return driverFailure(
      'not-found',
      `Issue #${target.number} does not exist in ${target.owner}/${target.repository}.`,
    )
  }
  const summary = mapSummary(session.host, `${target.owner}/${target.repository}`, issue)
  const fixedBy = await fixedByRead
  return ok({
    ...summary,
    body: issue.body,
    locked: issue.locked,
    reactions: mapReactions(issue.reactionGroups),
    ...(fixedBy.length === 0 ? {} : { fixedBy }),
  })
}

export async function readGithubIssueComments(
  session: GithubSession,
  target: IssueTarget,
  cursor: string | null,
) {
  const repo = repoTarget(target)
  const reply = await session.query({
    name: 'IssueComments',
    query: `query IssueComments($owner: String!, $name: String!, $number: Int!, $first: Int!, $after: String) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) {
          comments(first: $first, after: $after) {
            totalCount ${PAGE_INFO}
            nodes {
              id body createdAt updatedAt url viewerCanUpdate
              author { login avatarUrl ... on User { name } }
              reactionGroups { content viewerHasReacted reactors { totalCount } }
            }
          }
        }
      }
    }`,
    variables: {
      ...repoVariables(repo),
      number: target.number,
      first: MAX_COMMENTS_PAGE,
      after: cursor,
    },
    schema: CommentsReply,
  })
  if (!reply.ok) return reply
  if (reply.value.repository === null) return repositoryNotVisible(session.credential, repo)
  const issue = reply.value.repository.issue
  if (issue === null) {
    return driverFailure(
      'not-found',
      `Issue #${target.number} does not exist in ${target.owner}/${target.repository}.`,
    )
  }
  const items: IssueComment[] = (issue.comments.nodes ?? []).flatMap((node) =>
    node === null
      ? []
      : [
          {
            id: node.id,
            author: mapAuthor(node.author),
            body: node.body,
            createdAt: node.createdAt,
            updatedAt: node.updatedAt,
            url: node.url,
            reactions: mapReactions(node.reactionGroups),
            viewerCanUpdate: node.viewerCanUpdate,
          },
        ],
  )
  return ok({
    items,
    nextCursor: issue.comments.pageInfo.hasNextPage ? issue.comments.pageInfo.endCursor : null,
    totalCount: issue.comments.totalCount,
  })
}

export async function readGithubIssuePermissions(session: GithubSession, target: IssueTarget) {
  const repo = repoTarget(target)
  const reply = await session.query({
    name: 'IssuePermissions',
    query: `query IssuePermissions($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        viewerPermission
        issue(number: $number) { viewerCanUpdate locked }
      }
    }`,
    variables: { ...repoVariables(repo), number: target.number },
    schema: PermissionsReply,
  })
  if (!reply.ok) return reply
  if (reply.value.repository === null) return repositoryNotVisible(session.credential, repo)
  const perm = (reply.value.repository.viewerPermission ?? '').toUpperCase()
  const triageOrHigher =
    perm === 'ADMIN' || perm === 'MAINTAIN' || perm === 'WRITE' || perm === 'TRIAGE'
  const issue = reply.value.repository.issue
  const locked = issue?.locked === true
  const canUpdate = issue?.viewerCanUpdate === true || triageOrHigher
  return ok({
    canEdit: canUpdate,
    canComment: !locked || triageOrHigher,
    canEditState: canUpdate,
    canEditLabels: triageOrHigher,
    canEditAssignees: triageOrHigher,
    canCreate: true,
  })
}
