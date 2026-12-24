import { Schema, type SchemaType } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestActor,
  ChangeRequestCommit,
  ChangeRequestCommits,
} from '@shared/types/change-request-hosted'
import { type GithubSession, ok, repoVariables } from './github-driver-context'
import { checksStateOfRollup } from './github-driver-pull-request'
import { pullRequestOf, pullRequestQuery, pullRequestReply } from './github-driver-reads'
import { nodesOf, PAGE_INFO, PageInfoSchema } from './github-driver-schemas'

/*
 * A pull request's commits for the Pull requests page's Commits tab (issue #702, story 39):
 * oldest first, each with its headline, author, time and its own checks rollup, which GitHub
 * answers in the same query.
 */

const COMMITS_PAGE_SIZE = 100

const COMMIT_SELECTION = `
  commits(first: ${COMMITS_PAGE_SIZE}, after: $after) {
    totalCount ${PAGE_INFO}
    nodes { commit {
      oid messageHeadline authoredDate
      author { name user { login avatarUrl name } }
      statusCheckRollup { state }
    } }
  }`

const CommitSchema = Schema.Struct({
  oid: Schema.String,
  messageHeadline: Schema.String,
  authoredDate: Schema.NullOr(Schema.String),
  author: Schema.NullOr(
    Schema.Struct({
      name: Schema.NullOr(Schema.String),
      user: Schema.NullOr(
        Schema.Struct({
          login: Schema.String,
          avatarUrl: Schema.NullOr(Schema.String),
          name: Schema.NullOr(Schema.String),
        }),
      ),
    }),
  ),
  statusCheckRollup: Schema.NullOr(Schema.Struct({ state: Schema.String })),
})

const CommitsReply = pullRequestReply(
  Schema.Struct({
    commits: Schema.Struct({
      totalCount: Schema.Number,
      pageInfo: PageInfoSchema,
      nodes: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Struct({ commit: CommitSchema })))),
    }),
  }),
)

function toCommit(commit: SchemaType<typeof CommitSchema>) {
  const user = commit.author?.user ?? null
  const author: ChangeRequestActor | null =
    user === null
      ? null
      : {
          login: user.login,
          ...(user.name === null || user.name === '' ? {} : { name: user.name }),
          ...(user.avatarUrl === null ? {} : { avatarUrl: user.avatarUrl }),
        }
  const value: ChangeRequestCommit = {
    oid: commit.oid,
    headline: commit.messageHeadline,
    authorName: commit.author?.name ?? null,
    author,
    authoredAt: commit.authoredDate,
    checksState: checksStateOfRollup(commit.statusCheckRollup?.state ?? null),
  }
  return value
}

export async function readCommits(
  session: GithubSession,
  target: ChangeRequestTarget,
  cursor: string | null,
) {
  const reply = await session.query({
    name: 'PullRequestCommits',
    query: pullRequestQuery(
      'PullRequestCommits',
      '$number: Int!, $after: String',
      COMMIT_SELECTION,
    ),
    variables: { ...repoVariables(target.repository), number: target.number, after: cursor },
    schema: CommitsReply,
  })
  if (!reply.ok) return reply
  const pullRequest = pullRequestOf(session, target, reply.value)
  if (!pullRequest.ok) return pullRequest
  const { commits } = pullRequest.value
  const page: ChangeRequestCommits = {
    commits: nodesOf(commits).map((node) => toCommit(node.commit)),
    nextCursor: commits.pageInfo.hasNextPage ? commits.pageInfo.endCursor : null,
    totalCount: commits.totalCount,
  }
  return ok(page)
}
