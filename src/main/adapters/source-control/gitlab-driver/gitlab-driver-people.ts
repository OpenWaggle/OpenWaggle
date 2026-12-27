import { Schema } from '@shared/schema'
import type {
  ChangeRequestLabelCandidate,
  ChangeRequestLabelCandidates,
  ChangeRequestLabelsInput,
  ChangeRequestReviewerCandidate,
  ChangeRequestReviewerCandidates,
  ChangeRequestReviewersInput,
} from '@shared/types/change-request-conversation'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import { type GitlabApi, mergeRequestPath } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import { mergeRequestNotFound, ok, projectNotFound } from './gitlab-driver-context'
import { mutate, requestInput, restWrite } from './gitlab-driver-mutation'
import {
  ACTOR,
  ActorSchema,
  connectionSchema,
  fullPathOf,
  LABEL,
  LabelSchema,
  nodesOf,
  toActor,
  toLabel,
} from './gitlab-driver-schemas'

/*
 * Labels and reviewers. Candidates come with the request's current ones in one GraphQL call. A
 * reviewer's id is the username, which GitLab's reviewer mutation takes; GitLab has no team
 * reviewers. Labels are added and removed by name in one REST call.
 */

const CANDIDATES = 100

const LabelsReply = Schema.Struct({
  project: Schema.NullOr(
    Schema.Struct({
      labels: Schema.NullOr(
        Schema.Struct({
          pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean }),
          ...connectionSchema(LabelSchema).fields,
        }),
      ),
      mergeRequest: Schema.NullOr(
        Schema.Struct({
          labels: Schema.NullOr(connectionSchema(Schema.Struct({ title: Schema.String }))),
        }),
      ),
    }),
  ),
})

const LABELS_QUERY = `query LabelCandidates($fullPath: ID!, $iid: String!, $first: Int!) {
  project(fullPath: $fullPath) {
    labels(first: $first, includeAncestorGroups: true) { pageInfo { hasNextPage } nodes { ${LABEL} } }
    mergeRequest(iid: $iid) { labels { nodes { title } } }
  }
}`

export async function readLabelCandidates(api: GitlabApi, target: ChangeRequestTarget) {
  const reply = await api.graphql({
    query: LABELS_QUERY,
    variables: {
      fullPath: fullPathOf(target.repository),
      iid: String(target.number),
      first: CANDIDATES,
    },
    schema: LabelsReply,
  })
  if (!reply.ok) return reply
  const { project } = reply.value
  if (project === null) return projectNotFound(target.repository)
  if (project.mergeRequest === null) return mergeRequestNotFound(target.repository, target.number)
  const applied = new Set(nodesOf(project.mergeRequest.labels).map((label) => label.title))
  const value: ChangeRequestLabelCandidates = {
    candidates: nodesOf(project.labels).map((label) => {
      const candidate: ChangeRequestLabelCandidate = {
        ...toLabel(label),
        applied: applied.has(label.title),
      }
      return candidate
    }),
    truncated: project.labels?.pageInfo.hasNextPage === true,
  }
  return ok(value)
}

export function writeLabels(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestLabelsInput,
) {
  const names = input.labels.join(',')
  return restWrite(api, target, {
    method: 'PUT',
    path: mergeRequestPath(target.repository, target.number),
    body: input.applied ? { add_labels: names } : { remove_labels: names },
  })
}

const MemberSchema = Schema.Struct({
  user: Schema.NullOr(Schema.Struct({ ...ActorSchema.fields })),
})

const ReviewersReply = Schema.Struct({
  project: Schema.NullOr(
    Schema.Struct({
      projectMembers: Schema.NullOr(
        Schema.Struct({
          pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean }),
          ...connectionSchema(MemberSchema).fields,
        }),
      ),
      mergeRequest: Schema.NullOr(
        Schema.Struct({
          reviewers: Schema.NullOr(connectionSchema(Schema.Struct({ username: Schema.String }))),
        }),
      ),
    }),
  ),
})

const REVIEWERS_QUERY = `query ReviewerCandidates($fullPath: ID!, $iid: String!, $search: String, $first: Int!) {
  project(fullPath: $fullPath) {
    projectMembers(search: $search, first: $first, relations: [DIRECT, INHERITED]) {
      pageInfo { hasNextPage } nodes { user { ${ACTOR} } }
    }
    mergeRequest(iid: $iid) { reviewers { nodes { username } } }
  }
}`

export async function readReviewerCandidates(
  api: GitlabApi,
  target: ChangeRequestTarget,
  query: string | null,
) {
  const reply = await api.graphql({
    query: REVIEWERS_QUERY,
    variables: {
      fullPath: fullPathOf(target.repository),
      iid: String(target.number),
      search: query === null || query.trim() === '' ? null : query.trim(),
      first: CANDIDATES,
    },
    schema: ReviewersReply,
  })
  if (!reply.ok) return reply
  const { project } = reply.value
  if (project === null) return projectNotFound(target.repository)
  if (project.mergeRequest === null) return mergeRequestNotFound(target.repository, target.number)
  const requested = new Set(
    nodesOf(project.mergeRequest.reviewers).map((reviewer) => reviewer.username),
  )
  const candidates = nodesOf(project.projectMembers).flatMap((member) => {
    const actor = toActor(api.host, member.user)
    if (actor === null) return []
    const candidate: ChangeRequestReviewerCandidate = {
      ...actor,
      id: actor.login,
      kind: 'user',
      requested: requested.has(actor.login),
    }
    return [candidate]
  })
  const value: ChangeRequestReviewerCandidates = {
    candidates,
    truncated: project.projectMembers?.pageInfo.hasNextPage === true,
  }
  return ok(value)
}

export async function writeReviewers(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestReviewersInput,
) {
  if (input.reviewers.some((reviewer) => reviewer.kind === 'team')) {
    return gitlabFailure('unsupported', 'GitLab takes people as reviewers, not teams.')
  }
  return mutate(api, 'mergeRequestSetReviewers', 'MergeRequestSetReviewersInput', {
    ...requestInput(target),
    reviewerUsernames: input.reviewers.map((reviewer) => reviewer.id),
    operationMode: input.requested ? 'APPEND' : 'REMOVE',
  })
}
