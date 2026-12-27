import { Schema, type SchemaType } from '@shared/schema'
import type {
  OpenChangeRequestPayload,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type { ChangeRequestRepositoryTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { type GitlabApi, projectSegment } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import { ok, projectNotFound } from './gitlab-driver-context'
import { toState } from './gitlab-driver-merge-request'
import { fullPathOf, idNumber, repositoryOfPath, sameProjectPath } from './gitlab-driver-schemas'
import { draftlessTitle, draftTitle } from './gitlab-driver-draft-title'
import { mergeRequestUrl } from './gitlab-driver-merge-request'

/*
 * Opening a merge request. One GraphQL read gives the target project's id and default branch,
 * then one REST call creates the request in the source project, which is the target itself or a
 * fork, with the target named by `target_project_id`. A draft is a title GitLab reads as one. The
 * create is sent once; a lost answer leaves its outcome unknown.
 */

const TargetReply = Schema.Struct({
  project: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      repository: Schema.NullOr(Schema.Struct({ rootRef: Schema.NullOr(Schema.String) })),
    }),
  ),
})

const CreatedSchema = Schema.Struct({
  iid: Schema.Number,
  title: Schema.String,
  web_url: Schema.String,
  state: Schema.String,
  draft: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  source_branch: Schema.String,
  target_branch: Schema.String,
  target_project_id: Schema.Number,
  sha: Schema.NullOr(Schema.String),
  updated_at: Schema.NullOr(Schema.String),
  author: Schema.NullOr(Schema.Struct({ username: Schema.String })),
})

type Created = SchemaType<typeof CreatedSchema>

function toCreatedSummary(repository: SourceControlRepositoryIdentity, created: Created) {
  const summary: ChangeRequestSummary = {
    repository,
    number: created.iid,
    title: created.draft === true ? draftlessTitle(created.title) : created.title,
    url: mergeRequestUrl(repository, created.iid, created.web_url),
    baseRef: created.target_branch,
    headRef: created.source_branch,
    state: toState(created.state, created.draft === true),
    headCommit: created.sha,
    author: created.author?.username ?? null,
    reviewDecision: 'unknown',
    mergeability: 'unknown',
    checksState: 'unknown',
    updatedAt: created.updated_at,
  }
  return summary
}

function titleOf(payload: OpenChangeRequestPayload) {
  return payload.draft === true ? draftTitle(payload.title) : payload.title
}

/** The project the source branch lives in: the target, or the fork the payload names. */
function sourceOf(target: ChangeRequestRepositoryTarget, payload: OpenChangeRequestPayload) {
  const fork = payload.headRepository
  if (fork === undefined || sameProjectPath(fork, fullPathOf(target.repository))) {
    return target.repository
  }
  return repositoryOfPath(target.repository.host, fork)
}

async function readTarget(
  api: GitlabApi,
  target: ChangeRequestRepositoryTarget,
  payload: OpenChangeRequestPayload,
) {
  const read = await api.graphql({
    query:
      'query CreateTarget($fullPath: ID!) { project(fullPath: $fullPath) { id repository { rootRef } } }',
    variables: { fullPath: fullPathOf(target.repository) },
    schema: TargetReply,
  })
  if (!read.ok) return read
  const project = read.value.project
  const projectId = project === null ? null : idNumber(project.id)
  if (project === null || projectId === null) return projectNotFound(target.repository)
  const baseRef = payload.baseRef ?? project.repository?.rootRef ?? null
  if (baseRef === null) {
    return gitlabFailure(
      'invalid-target',
      `${fullPathOf(target.repository)} has no default branch to merge into.`,
    )
  }
  return ok({ projectId, baseRef })
}

function approvedElsewhere(
  target: ChangeRequestRepositoryTarget,
  payload: OpenChangeRequestPayload,
) {
  const approved = payload.targetRepository
  return (
    approved !== undefined && !sameProjectPath(fullPathOf(approved), fullPathOf(target.repository))
  )
}

export async function createMergeRequest(
  api: GitlabApi,
  target: ChangeRequestRepositoryTarget,
  payload: OpenChangeRequestPayload,
) {
  if (approvedElsewhere(target, payload)) {
    return gitlabFailure(
      'invalid-target',
      'The merge request would open in another project than the one approved.',
    )
  }
  const source = sourceOf(target, payload)
  if (source === null) {
    return gitlabFailure(
      'invalid-target',
      `${payload.headRepository ?? ''} is not a GitLab project path.`,
    )
  }
  const resolved = await readTarget(api, target, payload)
  if (!resolved.ok) return resolved
  const { projectId, baseRef } = resolved.value
  const created = await api.rest(
    {
      method: 'POST',
      path: `${projectSegment(source)}/merge_requests`,
      body: {
        source_branch: payload.headRef,
        target_branch: baseRef,
        target_project_id: projectId,
        title: titleOf(payload),
        description: payload.body ?? '',
      },
    },
    CreatedSchema,
  )
  if (!created.ok) return created
  if (created.value.target_project_id !== projectId) {
    return gitlabFailure(
      'invalid-target',
      'GitLab opened the merge request in another project than the one asked.',
    )
  }
  return ok(toCreatedSummary(target.repository, created.value))
}
