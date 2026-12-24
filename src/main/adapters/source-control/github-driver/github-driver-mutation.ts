import { Schema } from '@shared/schema'
import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { GithubJsonValue } from '../github-api/github-api-graphql'
import { type GithubSession, ok, repoVariables } from './github-driver-context'
import { pullRequestOf, pullRequestQuery, pullRequestReply } from './github-driver-reads'

/* What GitHub writes share: the pull request's node id, and running a mutation for its answer. */

/** A payload GitHub answers for a mutation that went through; null when it did not. */
export const Ack = Schema.Struct({ clientMutationId: Schema.NullOr(Schema.String) })

const PullRequestIdReply = pullRequestReply(
  Schema.Struct({ id: Schema.String, headRefOid: Schema.NullOr(Schema.String) }),
)

/** The pull request's node id and current head, which most writes read first. */
export async function readPullRequestId(session: GithubSession, target: ChangeRequestTarget) {
  const reply = await session.query({
    name: 'PullRequestId',
    query: pullRequestQuery('PullRequestId', '$number: Int!', 'id headRefOid'),
    variables: { ...repoVariables(target.repository), number: target.number },
    schema: PullRequestIdReply,
  })
  if (!reply.ok) return reply
  const pullRequest = pullRequestOf(session, target, reply.value)
  if (pullRequest.ok) session.nodeIds?.remember(session.host, target, pullRequest.value.id)
  return pullRequest
}

/**
 * Runs `mutation` and answers null. `field` is the mutation's root field; its payload must come
 * back, so a refused mutation fails even when GitHub answers HTTP 200. The payload selects only
 * `clientMutationId`, so an answer GitHub sends after applying it always decodes.
 */
export async function runMutation(
  session: GithubSession,
  input: {
    readonly name: string
    readonly field: string
    readonly mutation: string
    readonly variables: Readonly<Record<string, GithubJsonValue>>
  },
) {
  const reply = await session.mutate({
    name: input.name,
    query: input.mutation,
    variables: input.variables,
    schema: Schema.Struct({ [input.field]: Ack }),
  })
  if (!reply.ok) return reply
  const outcome: ChangeRequestOutcome<null> = ok(null)
  return outcome
}

/**
 * A mutation on the pull request's node: runs `mutation` with `$id`, the node id the driver read
 * before (a node id never changes), or reads it first. A remembered id GitHub no longer finds (the
 * repository was renamed or transferred, and its old name taken again) is dropped, and the
 * mutation runs once more with the id read again: GitHub applied nothing for an unknown node.
 */
export async function mutatePullRequest(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: {
    readonly name: string
    readonly field: string
    readonly mutation: string
    readonly variables?: Readonly<Record<string, GithubJsonValue>>
  },
) {
  const withId = (id: string) =>
    runMutation(session, { ...input, variables: { ...input.variables, id } })
  const read = async () => {
    const pullRequest = await readPullRequestId(session, target)
    return pullRequest.ok ? withId(pullRequest.value.id) : pullRequest
  }
  const known = session.nodeIds?.get(session.host, target) ?? null
  if (known === null) return read()
  const outcome = await withId(known)
  if (outcome.ok || outcome.code !== 'not-found') return outcome
  session.nodeIds?.forget(session.host, target)
  return read()
}
