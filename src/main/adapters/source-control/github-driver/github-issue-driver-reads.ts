import type { ChangeRequestImage } from '@shared/types/change-request-page'
import type { IssueComment, IssueTarget } from '@shared/types/issue-tracker'
import type { IssueHostListInput, IssueListInput } from '../../../ports/issue-tracker-driver'
import { driverFailure, pageSize } from '../change-request-driver-support'
import type { GithubApiClient } from '../github-api/github-api-client'
import { type GithubSession, ok, repoVariables } from './github-driver-context'
import { repositoryNotVisible } from './github-driver-failure'
import { imageAddressIn, imageHostAllowed } from './github-driver-image-address'
import { imageTypeOf } from './github-driver-images'
import { PAGE_INFO } from './github-driver-schemas'
import {
  buildSearchQuery,
  CommentHtmlReply,
  CommentsReply,
  DetailReply,
  IssueHtmlReply,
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
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const IMAGE_TIMEOUT_MS = 20_000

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

export async function readGithubRepoIssues(session: GithubSession, input: IssueListInput) {
  const repo = repoTarget(input.target)
  const reply = await session.query({
    name: 'RepositoryIssues',
    query: `query RepositoryIssues($owner: String!, $name: String!, $states: [IssueState!], $first: Int!, $after: String) {
      repository(owner: $owner, name: $name) {
        issues(states: $states, first: $first, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
          ${PAGE_INFO}
          nodes { ${SUMMARY_SELECTION} }
        }
      }
    }`,
    variables: {
      ...repoVariables(repo),
      states: [...STATES_FOR[input.state]],
      first: pageSize(input.limit),
      after: input.cursor ?? null,
    },
    schema: RepoListReply,
  })
  if (!reply.ok) return reply
  if (reply.value.repository === null) return repositoryNotVisible(session.credential, repo)
  const fallbackRepo = `${input.target.owner}/${input.target.repository}`
  const items = (reply.value.repository.issues.nodes ?? []).flatMap((node) =>
    node === null ? [] : [mapSummary(session.host, fallbackRepo, node)],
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

export async function readGithubIssueDetail(session: GithubSession, target: IssueTarget) {
  const repo = repoTarget(target)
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
  return ok({
    ...summary,
    body: issue.body,
    locked: issue.locked,
    reactions: mapReactions(issue.reactionGroups),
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

async function readIssueBodyHtml(
  session: GithubSession,
  target: IssueTarget,
  subjectId: string | null,
) {
  if (subjectId === null) {
    const reply = await session.query({
      name: 'IssueDescriptionHtml',
      query: `query IssueDescriptionHtml($owner: String!, $name: String!, $number: Int!) {
        repository(owner: $owner, name: $name) { issue(number: $number) { bodyHTML } }
      }`,
      variables: { ...repoVariables(repoTarget(target)), number: target.number },
      schema: IssueHtmlReply,
    })
    return reply.ok ? ok(reply.value.repository?.issue?.bodyHTML ?? null) : reply
  }
  const reply = await session.query({
    name: 'IssueCommentHtml',
    query: `query IssueCommentHtml($id: ID!) {
      node(id: $id) { ... on IssueComment { bodyHTML issue { number repository { nameWithOwner } } } }
    }`,
    variables: { id: subjectId },
    schema: CommentHtmlReply,
  })
  if (!reply.ok) return reply
  const node = reply.value.node
  const expectedRepo = `${target.owner}/${target.repository}`.toLowerCase()
  const matches =
    node?.issue?.number === target.number &&
    node.issue.repository.nameWithOwner.toLowerCase() === expectedRepo
  return ok(matches ? (node.bodyHTML ?? null) : null)
}

export async function readGithubIssueImage(
  session: GithubSession,
  client: GithubApiClient,
  target: IssueTarget,
  input: { readonly source: string; readonly subjectId: string | null },
) {
  const htmlReply = await readIssueBodyHtml(session, target, input.subjectId)
  if (!htmlReply.ok) return htmlReply
  const address = htmlReply.value === null ? null : imageAddressIn(htmlReply.value, input.source)
  if (address === null) {
    return ok<ChangeRequestImage>({
      status: 'refused',
      reason: 'not-in-item',
      message: 'This image is not in the description or comment any more.',
    })
  }
  const fetched = await client.media({
    url: address,
    allows: imageHostAllowed(session.host),
    maxBytes: MAX_IMAGE_BYTES,
    timeoutMs: IMAGE_TIMEOUT_MS,
  })
  if (!fetched.ok) {
    return ok<ChangeRequestImage>({
      status: 'refused',
      reason: fetched.reason,
      message: 'GitHub did not send this image.',
    })
  }
  const mimeType = imageTypeOf(fetched.bytes)
  if (mimeType === null) {
    return ok<ChangeRequestImage>({
      status: 'refused',
      reason: 'not-an-image',
      message: 'OpenWaggle shows PNG, JPEG, GIF and WebP images; this file is something else.',
    })
  }
  return ok<ChangeRequestImage>({
    status: 'image',
    dataUrl: `data:${mimeType};base64,${Buffer.from(fetched.bytes).toString('base64')}`,
    mimeType,
    bytes: fetched.bytes.byteLength,
  })
}
