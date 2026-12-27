import { Schema } from '@shared/schema'
import type { ChangeRequestRepositoryTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestForkParent } from '../../../ports/change-request-driver'
import type { ForkChangeRequestHead } from '../../../ports/source-control-provider'
import { type GitlabApi, projectSegment } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import { ok, projectNotFound } from './gitlab-driver-context'
import { SUMMARY, SummarySchema, toSummary } from './gitlab-driver-merge-request'
import {
  connectionSchema,
  fullPathOf,
  idNumber,
  nodesOf,
  repositoryOfPath,
  sameProjectPath,
} from './gitlab-driver-schemas'

/* Reads of a project rather than one request: its default branch, a branch's request, forks. */

/** Requests of one source branch read to find the one whose source is this project or a fork. */
const BRANCH_CANDIDATES = 20

const DefaultBranchReply = Schema.Struct({
  project: Schema.NullOr(
    Schema.Struct({
      repository: Schema.NullOr(Schema.Struct({ rootRef: Schema.NullOr(Schema.String) })),
    }),
  ),
})

export async function readDefaultBranch(api: GitlabApi, target: ChangeRequestRepositoryTarget) {
  const reply = await api.graphql({
    query:
      'query DefaultBranch($fullPath: ID!) { project(fullPath: $fullPath) { repository { rootRef } } }',
    variables: { fullPath: fullPathOf(target.repository) },
    schema: DefaultBranchReply,
  })
  if (!reply.ok) return reply
  if (reply.value.project === null) return projectNotFound(target.repository)
  const branch = reply.value.project.repository?.rootRef ?? null
  return branch === null
    ? gitlabFailure('not-found', `${fullPathOf(target.repository)} has no default branch yet.`)
    : ok(branch)
}

const ForkParentReply = Schema.Struct({
  project: Schema.NullOr(
    Schema.Struct({
      forkedFrom: Schema.optionalKey(Schema.NullOr(Schema.Struct({ fullPath: Schema.String }))),
    }),
  ),
})

/** REST shows `forked_from_project` only for a fork whose parent the account can read. */
const RestProjectSchema = Schema.Struct({
  forked_from_project: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ path_with_namespace: Schema.String })),
  ),
})

function forkParentOf(target: ChangeRequestRepositoryTarget, path: string | null) {
  const parent = path === null ? null : repositoryOfPath(target.repository.host, path)
  const value: ChangeRequestForkParent =
    parent === null ? { found: false } : { found: true, parent }
  return ok(value)
}

/** GraphQL names a fork's parent from GitLab 17.10; an older host answers it through REST. */
async function restForkParent(api: GitlabApi, target: ChangeRequestRepositoryTarget) {
  const read = await api.rest({ path: projectSegment(target.repository) }, RestProjectSchema)
  if (!read.ok) return read.code === 'not-found' ? projectNotFound(target.repository) : read
  return forkParentOf(target, read.value.forked_from_project?.path_with_namespace ?? null)
}

/** The project a fork came from. GitLab answers none when the parent is gone or hidden. */
export async function readForkParent(api: GitlabApi, target: ChangeRequestRepositoryTarget) {
  if (api.lacks('Project.forkedFrom')) return restForkParent(api, target)
  const reply = await api.graphql({
    query: (lacking) =>
      `query ForkParent($fullPath: ID!) { project(fullPath: $fullPath) { ${
        lacking.has('Project.forkedFrom') ? 'id' : 'forkedFrom { fullPath }'
      } } }`,
    variables: { fullPath: fullPathOf(target.repository) },
    schema: ForkParentReply,
  })
  if (!reply.ok) return reply
  if (reply.value.project === null) return projectNotFound(target.repository)
  const { forkedFrom } = reply.value.project
  if (forkedFrom === undefined) return restForkParent(api, target)
  return forkParentOf(target, forkedFrom?.fullPath ?? null)
}

const CandidateSchema = Schema.Struct({
  ...SummarySchema.fields,
  sourceProject: Schema.NullOr(Schema.Struct({ fullPath: Schema.String })),
  sourceProjectId: Schema.NullOr(Schema.Number),
})

const candidates = connectionSchema(CandidateSchema)

const BranchReply = Schema.Struct({
  project: Schema.NullOr(
    Schema.Struct({ id: Schema.String, open: candidates, latest: candidates }),
  ),
})

const BRANCH_QUERY = `query BranchMergeRequests($fullPath: ID!, $branches: [String!], $first: Int!) {
  project(fullPath: $fullPath) {
    id
    open: mergeRequests(sourceBranches: $branches, state: opened, sort: UPDATED_DESC, first: $first) {
      nodes { ${SUMMARY} sourceProject { fullPath } sourceProjectId }
    }
    latest: mergeRequests(sourceBranches: $branches, sort: UPDATED_DESC, first: $first) {
      nodes { ${SUMMARY} sourceProject { fullPath } sourceProjectId }
    }
  }
}`

async function branchCandidates(
  api: GitlabApi,
  target: ChangeRequestRepositoryTarget,
  ref: string,
) {
  const reply = await api.graphql({
    query: BRANCH_QUERY,
    variables: {
      fullPath: fullPathOf(target.repository),
      branches: [ref],
      first: BRANCH_CANDIDATES,
    },
    schema: BranchReply,
  })
  if (!reply.ok) return reply
  if (reply.value.project === null) return projectNotFound(target.repository)
  return ok(reply.value.project)
}

function noRequest(ref: string) {
  return gitlabFailure('no-change-request', `No merge request has ${ref} as its source branch.`)
}

/**
 * The request whose source is `ref` in this same project, open first, then the latest of any
 * state. A fork's branch of the same name is left out: its source project differs.
 */
export async function findForBranch(
  api: GitlabApi,
  target: ChangeRequestRepositoryTarget,
  ref: string,
) {
  const read = await branchCandidates(api, target, ref)
  if (!read.ok) return read
  const projectId = idNumber(read.value.id)
  const own = (row: { readonly sourceProjectId: number | null }) =>
    projectId !== null && row.sourceProjectId === projectId
  const found = nodesOf(read.value.open).find(own) ?? nodesOf(read.value.latest).find(own)
  return found === undefined ? noRequest(ref) : ok(toSummary(target.repository, found))
}

/** The open request in this project whose source is the fork's branch. */
export async function findForForkHead(
  api: GitlabApi,
  target: ChangeRequestRepositoryTarget,
  head: ForkChangeRequestHead,
) {
  const read = await branchCandidates(api, target, head.ref)
  if (!read.ok) return read
  const found = nodesOf(read.value.open).find(
    (row) =>
      row.sourceProject !== null && sameProjectPath(row.sourceProject.fullPath, head.repository),
  )
  return found === undefined ? noRequest(head.ref) : ok(toSummary(target.repository, found))
}
