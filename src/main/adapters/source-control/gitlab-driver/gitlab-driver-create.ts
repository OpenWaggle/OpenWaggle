import { Schema, type SchemaType } from '@shared/schema'
import type {
  OpenChangeRequestPayload,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type {
  ChangeRequestFailure,
  ChangeRequestRepositoryTarget,
  ChangeRequestValue,
} from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { type GitlabApi, projectSegment } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import { ok, projectNotFound } from './gitlab-driver-context'
import { fullPathOf, idNumber, repositoryOfPath, sameProjectPath } from './gitlab-driver-schemas'
import { draftlessTitle, draftTitle } from './gitlab-driver-draft-title'
import { mergeRequestUrl, toState } from './gitlab-driver-merge-request'
import { createMayHaveOpened } from '../change-request-driver-support'
import { findForBranch, findForForkHead } from './gitlab-driver-repository'

/*
 * Opening a merge request. One GraphQL read gives the target project's id and default branch,
 * then one REST call creates the request in the source project, which is the target itself or a
 * fork, with the target named by `target_project_id`. A draft is a title GitLab reads as one. The
 * create is sent once; after a lost answer or GitLab's "already exists", the open request for the
 * head and base is read and answered with a notice.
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

/**
 * The open request for the head and base after a failed create, by the rule the GitHub driver
 * follows (`createMayHaveOpened`): a lost answer may have opened it, and GitLab's 409 "Another open
 * merge request already exists for this source branch: !5" says one is open. The notice says which,
 * so a caller does not report that this create opened it. Any other refusal opened nothing.
 */
async function existingRequest(
  api: GitlabApi,
  target: ChangeRequestRepositoryTarget,
  source: SourceControlRepositoryIdentity,
  head: { readonly ref: string; readonly baseRef: string },
  failure: ChangeRequestFailure,
) {
  if (!createMayHaveOpened(failure)) return failure
  const sameProject = fullPathOf(source) === fullPathOf(target.repository)
  const fork = { ref: head.ref, owner: source.owner, repository: fullPathOf(source) }
  const found = sameProject
    ? await findForBranch(api, target, head.ref)
    : await findForForkHead(api, target, fork)
  const open = found.ok && (found.value.state === 'open' || found.value.state === 'draft')
  if (!found.ok || !open || found.value.baseRef !== head.baseRef) return failure
  const number = `!${found.value.number}`
  const notice =
    failure.code === 'unknown'
      ? `The answer to the create was lost, and ${number} is open for this branch, already or from this create.`
      : `${number} was already open for this branch, so no new one was opened.`
  const answer: ChangeRequestValue<ChangeRequestSummary> = { ...found, notice }
  return answer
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
  if (!created.ok) {
    return existingRequest(api, target, source, { ref: payload.headRef, baseRef }, created)
  }
  if (created.value.target_project_id !== projectId) {
    return gitlabFailure(
      'invalid-target',
      'GitLab opened the merge request in another project than the one asked.',
    )
  }
  return ok(toCreatedSummary(target.repository, created.value))
}
