import { Schema } from '@shared/schema'
import type {
  OpenChangeRequestPayload,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type {
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type { ChangeRequestForkParent } from '../../../ports/change-request-driver'
import type { ForkChangeRequestHead } from '../../../ports/source-control-provider'
import {
  type GithubSession,
  invalidRepositoryName,
  invalidSegmentName,
  ok,
  repoPath,
  repoVariables,
} from './github-driver-context'
import { driverFailure, repositoryNotVisible } from './github-driver-failure'
import {
  SummaryRowSchema,
  summarySelection,
  toRequestState,
  toSummary,
} from './github-driver-pull-request'
import { nodesOf, PAGE_INFO, PageInfoSchema } from './github-driver-schemas'

/* Reads and writes of a repository rather than one request: create, default branch, forks. */

/** Open requests with the branch's name read per page; GitHub cannot filter them by head owner. */
const FORK_HEAD_PAGE = 100
/** Pages read before the answer says the request could not be told apart. */
const MAX_FORK_HEAD_PAGES = 5

const DefaultBranchReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({ defaultBranchRef: Schema.NullOr(Schema.Struct({ name: Schema.String })) }),
  ),
})

export async function readDefaultBranch(
  session: GithubSession,
  target: ChangeRequestRepositoryTarget,
) {
  const reply = await session.query({
    name: 'DefaultBranch',
    query: `query DefaultBranch($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) { defaultBranchRef { name } }
    }`,
    variables: repoVariables(target.repository),
    schema: DefaultBranchReply,
  })
  if (!reply.ok) return reply
  const repository = reply.value.repository
  if (repository === null) return repositoryNotVisible(session.credential, target.repository)
  if (repository.defaultBranchRef === null) {
    return driverFailure('not-found', 'The repository has no default branch yet: it is empty.')
  }
  return ok(repository.defaultBranchRef.name)
}

const CreatedSchema = Schema.Struct({
  number: Schema.Number,
  title: Schema.String,
  html_url: Schema.String,
  state: Schema.String,
  draft: Schema.optionalKey(Schema.Boolean),
  updated_at: Schema.NullOr(Schema.String),
  user: Schema.NullOr(Schema.Struct({ login: Schema.String })),
  base: Schema.Struct({ ref: Schema.String }),
  head: Schema.Struct({ ref: Schema.String, sha: Schema.String }),
})

function headSpec(repository: SourceControlRepositoryIdentity, payload: OpenChangeRequestPayload) {
  const owner = payload.headOwner
  if (owner === undefined || owner.toLowerCase() === repository.owner.toLowerCase()) {
    return payload.headRef
  }
  // A fork's branch, named as GitHub's `head` parameter wants it.
  return `${owner}:${payload.headRef}`
}

/** The failure for a repository, owner or branch name no request may carry, or null. */
function invalidCreateNames(
  repository: SourceControlRepositoryIdentity,
  payload: OpenChangeRequestPayload,
) {
  const optional = (what: string, value: string | undefined) =>
    value === undefined ? null : invalidSegmentName(what, value)
  return (
    invalidRepositoryName(repository) ??
    invalidSegmentName('branch', payload.headRef) ??
    optional('branch', payload.baseRef) ??
    optional('repository owner', payload.headOwner)
  )
}

/** Opens a pull request; `payload.draft` opens it as a draft. */
export async function createPullRequest(
  session: GithubSession,
  target: ChangeRequestRepositoryTarget,
  payload: OpenChangeRequestPayload,
) {
  const repository = payload.targetRepository ?? target.repository
  if (repository.host !== target.repository.host) {
    return driverFailure('invalid-target', 'The approved base repository is on another host.')
  }
  const invalid = invalidCreateNames(repository, payload)
  if (invalid !== null) return invalid
  let base = payload.baseRef
  if (base === undefined) {
    const branch = await readDefaultBranch(session, { repository })
    if (!branch.ok) return branch
    base = branch.value
  }
  const reply = await session.rest({
    method: 'POST',
    path: `${repoPath(repository)}/pulls`,
    body: {
      title: payload.title,
      head: headSpec(repository, payload),
      base,
      ...(payload.body === undefined ? {} : { body: payload.body }),
      ...(payload.draft === undefined ? {} : { draft: payload.draft }),
    },
    schema: CreatedSchema,
  })
  if (!reply.ok) return reply
  const created = reply.value.data
  const summary: ChangeRequestSummary = {
    repository,
    number: created.number,
    title: created.title,
    url: created.html_url,
    baseRef: created.base.ref,
    headRef: created.head.ref,
    state: toRequestState(created.state.toUpperCase(), created.draft ?? false),
    headCommit: created.head.sha,
    author: created.user?.login ?? null,
    reviewDecision: 'unknown',
    mergeability: 'unknown',
    checksState: 'unknown',
    updatedAt: created.updated_at,
  }
  return ok(summary)
}

const ForkParentReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      parent: Schema.NullOr(
        Schema.Struct({ name: Schema.String, owner: Schema.Struct({ login: Schema.String }) }),
      ),
    }),
  ),
})

export async function readForkParent(
  session: GithubSession,
  target: ChangeRequestRepositoryTarget,
) {
  const reply = await session.query({
    name: 'ForkParent',
    query: `query ForkParent($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) { parent { name owner { login } } }
    }`,
    variables: repoVariables(target.repository),
    schema: ForkParentReply,
  })
  if (!reply.ok) return reply
  const repository = reply.value.repository
  if (repository === null) return repositoryNotVisible(session.credential, target.repository)
  const parent = repository.parent
  const value: ChangeRequestForkParent =
    parent === null
      ? { found: false }
      : {
          found: true,
          parent: {
            provider: 'github',
            host: target.repository.host,
            owner: parent.owner.login,
            repository: parent.name,
          },
        }
  return ok(value)
}

const ForkHeadReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      pullRequests: Schema.Struct({
        pageInfo: PageInfoSchema,
        nodes: Schema.NullOr(
          Schema.Array(
            Schema.NullOr(
              Schema.Struct({
                ...SummaryRowSchema.fields,
                headRepositoryOwner: Schema.NullOr(Schema.Struct({ login: Schema.String })),
              }),
            ),
          ),
        ),
      }),
    }),
  ),
})

function readForkHeadPage(
  session: GithubSession,
  target: ChangeRequestRepositoryTarget,
  ref: string,
  after: string | null,
) {
  return session.query({
    name: 'ForkHeadPullRequest',
    query: `query ForkHeadPullRequest($owner: String!, $name: String!, $ref: String!, $after: String) {
      repository(owner: $owner, name: $name) {
        pullRequests(headRefName: $ref, states: [OPEN], first: ${FORK_HEAD_PAGE}, after: $after) {
          ${PAGE_INFO} nodes { ${summarySelection(session.cloud)} headRepositoryOwner { login } }
        }
      }
    }`,
    variables: { ...repoVariables(target.repository), ref, after },
    schema: ForkHeadReply,
  })
}

/**
 * The open pull request in the target repository whose head is `head.owner`'s `head.ref`. GitHub
 * filters by branch name only, so pages are read until the owner's request turns up, for at most
 * `MAX_FORK_HEAD_PAGES`; past that the answer says it could not tell, never "none".
 */
export async function findForForkHead(
  session: GithubSession,
  target: ChangeRequestRepositoryTarget,
  head: ForkChangeRequestHead,
) {
  const owner = head.owner.toLowerCase()
  let after: string | null = null
  for (let page = 0; page < MAX_FORK_HEAD_PAGES; page++) {
    const reply = await readForkHeadPage(session, target, head.ref, after)
    if (!reply.ok) return reply
    const repository = reply.value.repository
    if (repository === null) return repositoryNotVisible(session.credential, target.repository)
    const row = nodesOf(repository.pullRequests).find(
      (entry) => entry.headRepositoryOwner?.login.toLowerCase() === owner,
    )
    if (row !== undefined) {
      const outcome: ChangeRequestOutcome<ChangeRequestSummary> = ok(
        toSummary(target.repository, row),
      )
      return outcome
    }
    const { pageInfo } = repository.pullRequests
    if (!pageInfo.hasNextPage) {
      return driverFailure(
        'no-change-request',
        `No open pull request comes from ${head.owner}:${head.ref}.`,
      )
    }
    after = pageInfo.endCursor
  }
  return driverFailure(
    'unknown',
    `More than ${MAX_FORK_HEAD_PAGES * FORK_HEAD_PAGE} open pull requests have a branch named ${head.ref}, and none of the first ones comes from ${head.owner}. Find the pull request on GitHub.`,
  )
}
