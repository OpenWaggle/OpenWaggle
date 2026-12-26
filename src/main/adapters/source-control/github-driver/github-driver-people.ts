import { Schema } from '@shared/schema'
import type {
  ChangeRequestLabelCandidate,
  ChangeRequestLabelCandidates,
  ChangeRequestLabelsInput,
  ChangeRequestReviewerCandidate,
  ChangeRequestReviewerCandidates,
  ChangeRequestReviewersInput,
} from '@shared/types/change-request-conversation'
import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import { createLogger } from '../../../logger'
import { type GithubSession, ok, repoPath, repoVariables } from './github-driver-context'
import { invalidSegmentName } from '../change-request-driver-support'
import { REQUESTED_REVIEWER, RequestedReviewerSchema } from './github-driver-detail'
import { repositoryNotVisible, pullRequestNotFound } from './github-driver-failure'
import {
  connectionSchema,
  IgnoredBody,
  LABEL,
  LabelSchema,
  nodesOf,
  toLabel,
} from './github-driver-schemas'

/*
 * Reviewers and labels. Candidates come from GraphQL; setting them goes through REST, which takes
 * logins, team slugs and label names, the ids the candidates carry. Reviewers are the people who
 * can be assigned in the repository (GitHub's own picker), and teams: those already requested,
 * plus the owner organization's teams when the token may read them (`read:org`).
 */

const logger = createLogger('github-change-request-driver')
const CANDIDATES = 100

const HasNextPage = Schema.Struct({ hasNextPage: Schema.Boolean })

const ReviewerReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      assignableUsers: Schema.Struct({
        pageInfo: HasNextPage,
        nodes: Schema.NullOr(
          Schema.Array(
            Schema.NullOr(
              Schema.Struct({
                login: Schema.String,
                name: Schema.NullOr(Schema.String),
                avatarUrl: Schema.NullOr(Schema.String),
              }),
            ),
          ),
        ),
      }),
      pullRequest: Schema.NullOr(
        Schema.Struct({
          author: Schema.NullOr(Schema.Struct({ login: Schema.String })),
          reviewRequests: Schema.NullOr(
            connectionSchema(Schema.Struct({ requestedReviewer: RequestedReviewerSchema })),
          ),
        }),
      ),
    }),
  ),
})

const TeamsReply = Schema.Struct({
  organization: Schema.NullOr(
    Schema.Struct({
      teams: Schema.Struct({
        pageInfo: HasNextPage,
        nodes: Schema.NullOr(
          Schema.Array(
            Schema.NullOr(
              Schema.Struct({
                slug: Schema.String,
                combinedSlug: Schema.String,
                name: Schema.String,
                avatarUrl: Schema.NullOr(Schema.String),
              }),
            ),
          ),
        ),
      }),
    }),
  ),
})

function teamCandidate(
  team: { slug: string; combinedSlug: string; name: string | null; avatarUrl: string | null },
  requested: boolean,
) {
  const candidate: ChangeRequestReviewerCandidate = {
    id: team.slug,
    kind: 'team',
    login: team.combinedSlug,
    ...(team.name === null ? {} : { name: team.name }),
    ...(team.avatarUrl === null ? {} : { avatarUrl: team.avatarUrl }),
    requested,
  }
  return candidate
}

/** The owner organization's teams, or none when the token may not read them. */
async function organizationTeams(
  session: GithubSession,
  target: ChangeRequestTarget,
  query: string | null,
) {
  const reply = await session.query({
    name: 'OrganizationTeams',
    query: `query OrganizationTeams($owner: String!, $query: String) {
      organization(login: $owner) {
        teams(first: ${CANDIDATES}, query: $query) {
          pageInfo { hasNextPage } nodes { slug combinedSlug name avatarUrl }
        }
      }
    }`,
    variables: { owner: target.repository.owner, query },
    schema: TeamsReply,
  })
  if (!reply.ok) {
    logger.debug('Reviewer candidates leave out teams', { host: session.host, code: reply.code })
    return { teams: [], more: false }
  }
  const teams = reply.value.organization?.teams ?? null
  return { teams: nodesOf(teams), more: teams?.pageInfo.hasNextPage ?? false }
}

export async function readReviewerCandidates(
  session: GithubSession,
  target: ChangeRequestTarget,
  query: string | null,
) {
  const reply = await session.query({
    name: 'ReviewerCandidates',
    query: `query ReviewerCandidates($owner: String!, $name: String!, $number: Int!, $query: String) {
      repository(owner: $owner, name: $name) {
        assignableUsers(first: ${CANDIDATES}, query: $query) {
          pageInfo { hasNextPage } nodes { login name avatarUrl }
        }
        pullRequest(number: $number) {
          author { login }
          reviewRequests(first: ${CANDIDATES}) { nodes { ${REQUESTED_REVIEWER} } }
        }
      }
    }`,
    variables: { ...repoVariables(target.repository), number: target.number, query },
    schema: ReviewerReply,
  })
  if (!reply.ok) return reply
  const repository = reply.value.repository
  if (repository === null) return repositoryNotVisible(session.credential, target.repository)
  if (repository.pullRequest === null) return pullRequestNotFound(target.repository, target.number)
  const requested = nodesOf(repository.pullRequest.reviewRequests).flatMap((request) =>
    request.requestedReviewer === null ? [] : [request.requestedReviewer],
  )
  const requestedUsers = new Set(requested.flatMap((entry) => entry.login ?? []))
  const requestedTeams = new Set(requested.flatMap((entry) => entry.slug ?? []))
  const author = repository.pullRequest.author?.login ?? null
  const users = nodesOf(repository.assignableUsers).flatMap((user) => {
    if (user.login === author) return []
    const candidate: ChangeRequestReviewerCandidate = {
      id: user.login,
      kind: 'user',
      login: user.login,
      ...(user.name === null || user.name === '' ? {} : { name: user.name }),
      ...(user.avatarUrl === null ? {} : { avatarUrl: user.avatarUrl }),
      requested: requestedUsers.has(user.login),
    }
    return [candidate]
  })
  const organization = await organizationTeams(session, target, query)
  const teams = new Map<string, ChangeRequestReviewerCandidate>()
  for (const entry of requested) {
    if (entry.slug === undefined || entry.combinedSlug === undefined) continue
    teams.set(
      entry.slug,
      teamCandidate(
        {
          slug: entry.slug,
          combinedSlug: entry.combinedSlug,
          name: entry.teamName ?? null,
          avatarUrl: entry.teamAvatarUrl ?? null,
        },
        true,
      ),
    )
  }
  for (const team of organization.teams) {
    if (!teams.has(team.slug)) {
      teams.set(team.slug, teamCandidate(team, requestedTeams.has(team.slug)))
    }
  }
  const candidates: ChangeRequestReviewerCandidates = {
    candidates: [...users, ...teams.values()],
    truncated: repository.assignableUsers.pageInfo.hasNextPage || organization.more,
  }
  return ok(candidates)
}

export async function writeReviewers(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestReviewersInput,
) {
  const reviewers = input.reviewers
    .filter((entry) => entry.kind === 'user')
    .map((entry) => entry.id)
  const teams = input.reviewers.filter((entry) => entry.kind === 'team').map((entry) => entry.id)
  const reply = await session.rest({
    method: input.requested ? 'POST' : 'DELETE',
    path: `${repoPath(target.repository)}/pulls/${target.number}/requested_reviewers`,
    body: { reviewers, team_reviewers: teams },
    schema: IgnoredBody,
  })
  if (!reply.ok) return reply
  const outcome: ChangeRequestOutcome<null> = ok(null)
  return outcome
}

const LabelsReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      labels: Schema.NullOr(
        Schema.Struct({
          pageInfo: HasNextPage,
          nodes: Schema.NullOr(Schema.Array(Schema.NullOr(LabelSchema))),
        }),
      ),
      pullRequest: Schema.NullOr(
        Schema.Struct({
          labels: Schema.NullOr(connectionSchema(Schema.Struct({ name: Schema.String }))),
        }),
      ),
    }),
  ),
})

export async function readLabelCandidates(session: GithubSession, target: ChangeRequestTarget) {
  const reply = await session.query({
    name: 'LabelCandidates',
    query: `query LabelCandidates($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        labels(first: ${CANDIDATES}, orderBy: { field: NAME, direction: ASC }) {
          pageInfo { hasNextPage } nodes { ${LABEL} }
        }
        pullRequest(number: $number) { labels(first: ${CANDIDATES}) { nodes { name } } }
      }
    }`,
    variables: { ...repoVariables(target.repository), number: target.number },
    schema: LabelsReply,
  })
  if (!reply.ok) return reply
  const repository = reply.value.repository
  if (repository === null) return repositoryNotVisible(session.credential, target.repository)
  if (repository.pullRequest === null) return pullRequestNotFound(target.repository, target.number)
  const applied = new Set(nodesOf(repository.pullRequest.labels).map((label) => label.name))
  const candidates: ChangeRequestLabelCandidates = {
    candidates: nodesOf(repository.labels).map((label) => {
      const candidate: ChangeRequestLabelCandidate = {
        ...toLabel(label),
        applied: applied.has(label.name),
      }
      return candidate
    }),
    truncated: repository.labels?.pageInfo.hasNextPage ?? false,
  }
  return ok(candidates)
}

export async function writeLabels(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestLabelsInput,
) {
  // A label named `.` or `..` would turn `DELETE …/labels/<name>` into another endpoint.
  for (const label of input.labels) {
    const invalid = invalidSegmentName('label', label)
    if (invalid !== null) return invalid
  }
  const labelsPath = `${repoPath(target.repository)}/issues/${target.number}/labels`
  if (input.applied) {
    const reply = await session.rest({
      method: 'POST',
      path: labelsPath,
      body: { labels: [...input.labels] },
      schema: IgnoredBody,
    })
    return reply.ok ? ok(null) : reply
  }
  for (const label of input.labels) {
    const reply = await session.rest({
      method: 'DELETE',
      path: `${labelsPath}/${encodeURIComponent(label)}`,
      schema: IgnoredBody,
    })
    // A label that is not on the request is already where the caller wants it.
    if (!reply.ok && reply.code !== 'not-found') return reply
  }
  const outcome: ChangeRequestOutcome<null> = ok(null)
  return outcome
}
