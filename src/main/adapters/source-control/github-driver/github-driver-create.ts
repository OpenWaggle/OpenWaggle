import { Schema } from '@shared/schema'
import type {
  OpenChangeRequestPayload,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { type GithubSession, ok, repoPath } from './github-driver-context'
import { invalidRepositoryName, invalidSegmentName } from '../change-request-driver-support'
import { driverFailure } from './github-driver-failure'
import { toRequestState } from './github-driver-pull-request'
import { findForForkHead, readDefaultBranch } from './github-driver-repository'

/* Opening a pull request, from a branch of the repository or of a fork. */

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

const OwnerSchema = Schema.Struct({ type: Schema.String })

/** The fork's owner when the head is a fork's branch, or null for a branch of the repository. */
function forkOwner(repository: SourceControlRepositoryIdentity, payload: OpenChangeRequestPayload) {
  const owner = payload.headOwner
  if (owner === undefined || owner.toLowerCase() === repository.owner.toLowerCase()) return null
  return owner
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

/**
 * GitHub's `head` and `head_repo` for the request. A fork's branch is named `owner:branch`.
 * `head_repo` is sent only for a fork an organisation owns: GitHub needs it to tell that
 * organisation's forks of one repository apart, and a person owns one fork at most.
 */
async function headFields(
  session: GithubSession,
  repository: SourceControlRepositoryIdentity,
  payload: OpenChangeRequestPayload,
) {
  const owner = forkOwner(repository, payload)
  if (owner === null) return { head: payload.headRef }
  const head = `${owner}:${payload.headRef}`
  const reply = await session.rest({
    path: `/users/${encodeURIComponent(owner)}`,
    schema: OwnerSchema,
  })
  if (!reply.ok || reply.value.data.type !== 'Organization') return { head }
  const forkName = payload.headRepository?.split('/').filter(Boolean).at(-1)
  return { head, head_repo: forkName ?? repository.repository }
}

/** Whether GitHub may hold a request for this head although the create call failed. */
function mayExist(failure: ChangeRequestFailure) {
  // `rejected` is how "a pull request already exists" arrives; `unknown` is a lost answer.
  return failure.code === 'rejected' || failure.code === 'unknown'
}

/**
 * The open request for the head a failed create named, or the create's own failure. It makes a
 * repeated create, and one whose answer was lost, come back as the request instead of an error.
 */
async function existingRequest(
  session: GithubSession,
  repository: SourceControlRepositoryIdentity,
  payload: OpenChangeRequestPayload,
  base: string,
  failure: ChangeRequestFailure,
) {
  if (!mayExist(failure)) return failure
  const found = await findForForkHead(
    session,
    { repository },
    {
      ref: payload.headRef,
      owner: forkOwner(repository, payload) ?? repository.owner,
      repository: payload.headRepository ?? '',
    },
  )
  if (!found.ok || found.value.baseRef !== base) return failure
  return found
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
      ...(await headFields(session, repository, payload)),
      base,
      ...(payload.body === undefined ? {} : { body: payload.body }),
      ...(payload.draft === undefined ? {} : { draft: payload.draft }),
    },
    schema: CreatedSchema,
  })
  if (!reply.ok) return existingRequest(session, repository, payload, base, reply)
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
  const outcome: ChangeRequestOutcome<ChangeRequestSummary> = ok(summary)
  return outcome
}
