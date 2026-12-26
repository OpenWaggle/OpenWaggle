import { Schema } from '@shared/schema'
import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestListState,
  ChangeRequestPage,
  ChangeRequestViewer,
} from '@shared/types/change-request-hosted'
import type { ChangeRequestListInput } from '../../../ports/change-request-driver'
import { type GithubSession, ok, repoVariables } from './github-driver-context'
import {
  DetailSchema,
  detailSelection,
  detailVariableDeclarations,
  detailVariables,
  toDetail,
} from './github-driver-detail'
import { pullRequestNotFound, repositoryNotVisible } from './github-driver-failure'
import { SummaryRowSchema, summarySelection, toSummary } from './github-driver-pull-request'
import { nodesOf, PAGE_INFO, PageInfoSchema } from './github-driver-schemas'

/* The required reads: the viewer, a repository's list, one request's summary and detail. */

const MAX_PAGE_SIZE = 100

/** The `repository { pullRequest { … } }` envelope of a read of one request. */
export function pullRequestReply<S extends Schema.Top>(pullRequest: S) {
  return Schema.Struct({
    repository: Schema.NullOr(Schema.Struct({ pullRequest: Schema.NullOr(pullRequest) })),
  })
}

/** A query of one request; `declarations` must declare `$number` and any other variable. */
export function pullRequestQuery(name: string, declarations: string, selection: string) {
  return `query ${name}($owner: String!, $name: String!, ${declarations}) {
    repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${selection} } }
  }`
}

/** The pull request of a read, or the failure that names what is missing. */
export function pullRequestOf<P>(
  session: GithubSession,
  target: ChangeRequestTarget,
  data: { readonly repository: { readonly pullRequest: P | null } | null },
) {
  if (data.repository === null) return repositoryNotVisible(session.credential, target.repository)
  if (data.repository.pullRequest === null) {
    return pullRequestNotFound(target.repository, target.number)
  }
  return ok(data.repository.pullRequest)
}

export function pageSize(limit: number) {
  return Math.min(Math.max(1, Math.floor(limit)), MAX_PAGE_SIZE)
}

const ViewerReply = Schema.Struct({
  viewer: Schema.Struct({ login: Schema.String, name: Schema.NullOr(Schema.String) }),
})

export async function readViewer(session: GithubSession) {
  const reply = await session.query({
    name: 'Viewer',
    query: 'query Viewer { viewer { login name } }',
    variables: {},
    schema: ViewerReply,
  })
  if (!reply.ok) return reply
  const { login, name } = reply.value.viewer
  const viewer: ChangeRequestViewer = { login, ...(name === null || name === '' ? {} : { name }) }
  return ok(viewer)
}

const SummaryReply = pullRequestReply(SummaryRowSchema)

export async function readSummary(session: GithubSession, target: ChangeRequestTarget) {
  const reply = await session.query({
    name: 'PullRequestSummary',
    query: pullRequestQuery('PullRequestSummary', '$number: Int!', summarySelection(session.cloud)),
    variables: { ...repoVariables(target.repository), number: target.number },
    schema: SummaryReply,
  })
  if (!reply.ok) return reply
  const row = pullRequestOf(session, target, reply.value)
  return row.ok ? ok(toSummary(target.repository, row.value)) : row
}

const DetailReply = pullRequestReply(DetailSchema)

export async function readDetail(session: GithubSession, target: ChangeRequestTarget) {
  const reply = await session.query({
    name: 'PullRequestDetail',
    query: pullRequestQuery(
      'PullRequestDetail',
      detailVariableDeclarations(session.cloud),
      detailSelection(session.cloud),
    ),
    variables: {
      ...repoVariables(target.repository),
      ...detailVariables(session.cloud, target.number),
    },
    schema: DetailReply,
  })
  if (!reply.ok) return reply
  const detail = pullRequestOf(session, target, reply.value)
  if (!detail.ok) return detail
  // A write to this request names it by this id (github-driver-mutation.ts).
  session.nodeIds?.remember(session.host, target, detail.value.id)
  return ok(toDetail(target.repository, detail.value))
}

const LIST_STATES: Readonly<Record<ChangeRequestListState, readonly string[] | null>> = {
  open: ['OPEN'],
  closed: ['CLOSED'],
  merged: ['MERGED'],
  all: null,
}

function listStates(state: ChangeRequestListState) {
  const states = LIST_STATES[state]
  return states === null ? null : [...states]
}

const ListReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      pullRequests: Schema.Struct({
        pageInfo: PageInfoSchema,
        nodes: Schema.NullOr(Schema.Array(Schema.NullOr(SummaryRowSchema))),
      }),
    }),
  ),
})

function listQuery(cloud: boolean) {
  return `query RepositoryPullRequests(
    $owner: String!, $name: String!, $first: Int!, $after: String, $states: [PullRequestState!]
  ) {
    repository(owner: $owner, name: $name) {
      pullRequests(
        first: $first, after: $after, states: $states,
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) { ${PAGE_INFO} nodes { ${summarySelection(cloud)} } }
    }
  }`
}

/** Newest-updated first; `cursor` is GitHub's own. */
export async function readRepositoryList(session: GithubSession, input: ChangeRequestListInput) {
  const { repository } = input.target
  const reply = await session.query({
    name: 'RepositoryPullRequests',
    query: listQuery(session.cloud),
    variables: {
      ...repoVariables(repository),
      first: pageSize(input.limit),
      after: input.cursor ?? null,
      states: listStates(input.state),
    },
    schema: ListReply,
  })
  if (!reply.ok) return reply
  if (reply.value.repository === null) return repositoryNotVisible(session.credential, repository)
  const { pullRequests } = reply.value.repository
  const page: ChangeRequestPage = {
    items: nodesOf(pullRequests).map((row) => toSummary(repository, row)),
    nextCursor: pullRequests.pageInfo.hasNextPage ? pullRequests.pageInfo.endCursor : null,
  }
  const outcome: ChangeRequestOutcome<ChangeRequestPage> = ok(page)
  return outcome
}
