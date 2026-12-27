import { Schema } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestCommit, ChangeRequestCommits } from '@shared/types/change-request-hosted'
import type { GitlabApi } from './gitlab-api-client'
import {
  mergeRequestOf,
  mergeRequestQuery,
  mergeRequestReply,
  mergeRequestVariables,
  ok,
} from './gitlab-driver-context'
import { pipelineChecksState } from './gitlab-driver-merge-request'
import { ACTOR, ActorSchema, connectionSchema, nodesOf, toActor } from './gitlab-driver-schemas'

/*
 * A request's commits, oldest first. GitLab lists them newest first, so a page is read from the
 * end (`last`, `before`) and turned around; the next, newer page starts before this one's first.
 * A commit's checks are its latest pipeline's status. One GraphQL call a page.
 */

const COMMITS_PAGE = 100

const CommitSchema = Schema.Struct({
  sha: Schema.String,
  title: Schema.NullOr(Schema.String),
  authorName: Schema.NullOr(Schema.String),
  authoredDate: Schema.NullOr(Schema.String),
  author: Schema.NullOr(ActorSchema),
  pipelines: Schema.NullOr(connectionSchema(Schema.Struct({ status: Schema.String }))),
})

const CommitsReply = mergeRequestReply(
  Schema.Struct({
    commitCount: Schema.NullOr(Schema.Number),
    commits: Schema.NullOr(
      Schema.Struct({
        pageInfo: Schema.Struct({
          hasPreviousPage: Schema.Boolean,
          startCursor: Schema.NullOr(Schema.String),
        }),
        ...connectionSchema(CommitSchema).fields,
      }),
    ),
  }),
)

const SELECTION = `commitCount
  commits(last: ${COMMITS_PAGE}, before: $before) {
    pageInfo { hasPreviousPage startCursor }
    nodes { sha title authorName authoredDate author { ${ACTOR} } pipelines(first: 1) { nodes { status } } }
  }`

export async function readCommits(
  api: GitlabApi,
  target: ChangeRequestTarget,
  cursor: string | null,
) {
  const reply = await api.graphql({
    query: mergeRequestQuery(SELECTION, ', $before: String'),
    variables: { ...mergeRequestVariables(target), before: cursor },
    schema: CommitsReply,
  })
  if (!reply.ok) return reply
  const request = mergeRequestOf(target, reply.value)
  if (!request.ok) return request
  const { commits, commitCount } = request.value
  const items = nodesOf(commits).map((commit) => {
    const value: ChangeRequestCommit = {
      oid: commit.sha,
      headline: commit.title ?? '',
      authorName: commit.authorName,
      author: toActor(api.host, commit.author),
      authoredAt: commit.authoredDate,
      checksState: pipelineChecksState(nodesOf(commit.pipelines)[0]?.status ?? null),
    }
    return value
  })
  const page: ChangeRequestCommits = {
    commits: items.toReversed(),
    nextCursor: commits?.pageInfo.hasPreviousPage === true ? commits.pageInfo.startCursor : null,
    totalCount: commitCount,
  }
  return ok(page)
}
