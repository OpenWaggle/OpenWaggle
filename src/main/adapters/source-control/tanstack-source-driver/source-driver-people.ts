import { Schema } from '@shared/schema'
import type {
  ChangeRequestLabelCandidates,
  ChangeRequestLabelsInput,
  ChangeRequestReviewerCandidates,
  ChangeRequestReviewersInput,
} from '@shared/types/change-request-conversation'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import { driverFailure } from '../github-driver/github-driver-failure'
import { ok, repoPath, type SourceSession } from './source-driver-context'
import { pullPath, readPull } from './source-driver-reads'

/*
 * Labels and review requests. Source names people by username and has no teams to request, and
 * its people picker (`GET /assignees`) lists at most 50 people of the repository.
 */

const MAX_ASSIGNEES = 50

const LabelsSchema = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    color: Schema.optionalKey(Schema.NullOr(Schema.String)),
    description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
)

const AssigneesSchema = Schema.Array(
  Schema.Struct({
    username: Schema.String,
    displayName: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
)

export async function readLabelCandidates(session: SourceSession, target: ChangeRequestTarget) {
  const [labels, pull] = await Promise.all([
    session.json({ path: `${repoPath(target.repository)}/labels`, schema: LabelsSchema }),
    readPull(session, target),
  ])
  if (!labels.ok) return labels
  if (!pull.ok) return pull
  const applied = new Set(pull.value.labels)
  const value: ChangeRequestLabelCandidates = {
    candidates: labels.value.map((label) => ({
      name: label.name,
      ...(label.color === null || label.color === undefined ? {} : { color: label.color }),
      ...(label.description === null || label.description === undefined || label.description === ''
        ? {}
        : { description: label.description }),
      applied: applied.has(label.name),
    })),
    truncated: false,
  }
  return ok(value)
}

/** Adds the labels in one call; removes them one by one, as Source deletes a label by name. */
export async function writeLabels(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestLabelsInput,
) {
  const path = `${repoPath(target.repository)}/issues/${target.number}/labels`
  if (input.applied) {
    const sent = await session.json({
      method: 'POST',
      path,
      body: { labels: [...input.labels] },
      schema: Schema.Unknown,
    })
    return sent.ok ? ok(null) : sent
  }
  for (const label of input.labels) {
    const sent = await session.json({
      method: 'DELETE',
      path: `${path}/${encodeURIComponent(label)}`,
      schema: Schema.Unknown,
    })
    if (!sent.ok) return sent
  }
  return ok(null)
}

export async function readReviewerCandidates(
  session: SourceSession,
  target: ChangeRequestTarget,
  query: string | null,
) {
  const [people, pull] = await Promise.all([
    session.json({ path: `${repoPath(target.repository)}/assignees`, schema: AssigneesSchema }),
    readPull(session, target),
  ])
  if (!people.ok) return people
  if (!pull.ok) return pull
  const requested = new Set((pull.value.reviewRequests ?? []).map((login) => login.toLowerCase()))
  const needle = query?.trim().toLowerCase() ?? ''
  const value: ChangeRequestReviewerCandidates = {
    candidates: people.value
      .filter((person) => {
        const name = `${person.username} ${person.displayName ?? ''}`.toLowerCase()
        return needle === '' || name.includes(needle)
      })
      .map((person) => ({
        id: person.username,
        login: person.username,
        ...(person.displayName === null ||
        person.displayName === undefined ||
        person.displayName === ''
          ? {}
          : { name: person.displayName }),
        kind: 'user' as const,
        requested: requested.has(person.username.toLowerCase()),
      })),
    truncated: people.value.length >= MAX_ASSIGNEES,
  }
  return ok(value)
}

export async function writeReviewers(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestReviewersInput,
) {
  if (input.reviewers.some((reviewer) => reviewer.kind === 'team')) {
    return driverFailure('unsupported', 'TanStack Source requests reviews from people, not teams.')
  }
  const usernames = input.reviewers.map((reviewer) => reviewer.id)
  const sent = await session.json({
    method: 'POST',
    path: `${pullPath(target)}/reviewers`,
    body: input.requested ? { add: usernames } : { remove: usernames },
    schema: Schema.Unknown,
  })
  return sent.ok ? ok(null) : sent
}
