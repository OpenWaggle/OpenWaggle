import { Schema } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestListState,
  ChangeRequestPage,
  ChangeRequestViewer,
} from '@shared/types/change-request-hosted'
import type { ChangeRequestListInput } from '../../../ports/change-request-driver'
import type { GitlabApi } from './gitlab-api-client'
import { glabSignedOut } from './gitlab-api-failure'
import {
  mergeRequestOf,
  mergeRequestReply,
  mergeRequestQuery,
  mergeRequestVariables,
  ok,
  projectNotFound,
} from './gitlab-driver-context'
import { DetailSchema, detailSelection, toDetail } from './gitlab-driver-detail'
import { SUMMARY, SummarySchema, toSummary } from './gitlab-driver-merge-request'
import {
  connectionSchema,
  fullPathOf,
  nodesOf,
  PAGE_INFO,
  PageInfoSchema,
} from './gitlab-driver-schemas'

/* The required reads: the viewer, a project's list, one request's summary and detail. One GraphQL call each. */

const MAX_PAGE_SIZE = 100

export function pageSize(limit: number) {
  return Math.min(Math.max(1, Math.floor(limit)), MAX_PAGE_SIZE)
}

const ViewerReply = Schema.Struct({
  currentUser: Schema.NullOr(
    Schema.Struct({ username: Schema.String, name: Schema.NullOr(Schema.String) }),
  ),
})

/** The glab account; GitLab answers a null user to a call without a sign-in. */
export async function readViewer(api: GitlabApi) {
  const reply = await api.graphql({
    query: 'query Viewer { currentUser { username name } }',
    variables: {},
    schema: ViewerReply,
  })
  if (!reply.ok) return reply
  const user = reply.value.currentUser
  if (user === null) return glabSignedOut(api.host)
  const viewer: ChangeRequestViewer = {
    login: user.username,
    ...(user.name === null || user.name === '' ? {} : { name: user.name }),
  }
  return ok(viewer)
}

const SummaryReply = mergeRequestReply(SummarySchema)

export async function readSummary(api: GitlabApi, target: ChangeRequestTarget) {
  const reply = await api.graphql({
    query: mergeRequestQuery(SUMMARY),
    variables: mergeRequestVariables(target),
    schema: SummaryReply,
  })
  if (!reply.ok) return reply
  const row = mergeRequestOf(target, reply.value)
  return row.ok ? ok(toSummary(target.repository, row.value)) : row
}

const DetailReply = mergeRequestReply(DetailSchema)

export async function readDetail(api: GitlabApi, target: ChangeRequestTarget) {
  const reply = await api.graphql({
    query: (lacking) => mergeRequestQuery(detailSelection(lacking)),
    variables: mergeRequestVariables(target),
    schema: DetailReply,
  })
  if (!reply.ok) return reply
  const detail = mergeRequestOf(target, reply.value)
  return detail.ok ? ok(toDetail(target.repository, detail.value)) : detail
}

export const LIST_STATES: Readonly<Record<ChangeRequestListState, string>> = {
  open: 'opened',
  closed: 'closed',
  merged: 'merged',
  all: 'all',
}

const ListReply = Schema.Struct({
  project: Schema.NullOr(
    Schema.Struct({
      mergeRequests: Schema.Struct({
        count: Schema.optionalKey(Schema.NullOr(Schema.Number)),
        pageInfo: PageInfoSchema,
        ...connectionSchema(SummarySchema).fields,
      }),
    }),
  ),
})

const LIST_QUERY = `query ProjectMergeRequests(
  $fullPath: ID!, $state: MergeRequestState, $first: Int!, $after: String
) {
  project(fullPath: $fullPath) {
    mergeRequests(state: $state, sort: UPDATED_DESC, first: $first, after: $after) {
      count ${PAGE_INFO} nodes { ${SUMMARY} }
    }
  }
}`

/** Newest-updated first; the cursor is GitLab's own. */
export async function readProjectList(api: GitlabApi, input: ChangeRequestListInput) {
  const { repository } = input.target
  const reply = await api.graphql({
    query: LIST_QUERY,
    variables: {
      fullPath: fullPathOf(repository),
      state: LIST_STATES[input.state],
      first: pageSize(input.limit),
      after: input.cursor ?? null,
    },
    schema: ListReply,
  })
  if (!reply.ok) return reply
  if (reply.value.project === null) return projectNotFound(repository)
  const { mergeRequests } = reply.value.project
  const page: ChangeRequestPage = {
    items: nodesOf(mergeRequests).map((row) => toSummary(repository, row)),
    nextCursor: mergeRequests.pageInfo.hasNextPage ? mergeRequests.pageInfo.endCursor : null,
    ...(mergeRequests.count === undefined || mergeRequests.count === null
      ? {}
      : { totalCount: mergeRequests.count }),
  }
  return ok(page)
}
