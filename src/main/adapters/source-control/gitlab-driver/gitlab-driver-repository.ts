import { Schema } from '@shared/schema'
import type { ChangeRequestRepositoryTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestForkParent } from '../../../ports/change-request-driver'
import type { ForkChangeRequestHead } from '../../../ports/source-control-provider'
import type { GitlabApi } from './gitlab-api-client'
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
    Schema.Struct({ forkedFrom: Schema.NullOr(Schema.Struct({ fullPath: Schema.String })) }),
  ),
})

/** The project a fork came from. GitLab answers none when the parent is gone or hidden. */
export async function readForkParent(api: GitlabApi, target: ChangeRequestRepositoryTarget) {
  const reply = await api.graphql({
    query:
      'query ForkParent($fullPath: ID!) { project(fullPath: $fullPath) { forkedFrom { fullPath } } }',
    variables: { fullPath: fullPathOf(target.repository) },
    schema: ForkParentReply,
  })
  if (!reply.ok) return reply
  if (reply.value.project === null) return projectNotFound(target.repository)
  const path = reply.value.project.forkedFrom?.fullPath ?? null
  const parent = path === null ? null : repositoryOfPath(target.repository.host, path)
  const value: ChangeRequestForkParent =
    parent === null ? { found: false } : { found: true, parent }
  return ok(value)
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
