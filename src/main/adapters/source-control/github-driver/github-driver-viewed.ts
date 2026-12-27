import { Schema } from '@shared/schema'
import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestViewedFile,
  ChangeRequestViewedFiles,
} from '@shared/types/change-request-hosted'
import { type GithubSession, ok, repoVariables } from './github-driver-context'
import { driverFailure } from '../change-request-driver-support'
import { Ack, readPullRequestId } from './github-driver-mutation'
import { pullRequestOf, pullRequestQuery, pullRequestReply } from './github-driver-reads'
import { nodesOf, PAGE_INFO, PageInfoSchema } from './github-driver-schemas'

/* Which files the viewer marked viewed on GitHub, and marking them. GraphQL only. */

const VIEWED_PAGE = 100
const MAX_VIEWED_PAGES = 10
/** Marks sent in one mutation document. */
const MARKS_PER_MUTATION = 25
/** Marks one call takes: four mutations. A larger set is refused before anything is sent. */
const MAX_MARKS_PER_CALL = 100

const ViewedReply = pullRequestReply(
  Schema.Struct({
    files: Schema.NullOr(
      Schema.Struct({
        pageInfo: PageInfoSchema,
        nodes: Schema.NullOr(
          Schema.Array(
            Schema.NullOr(Schema.Struct({ path: Schema.String, viewerViewedState: Schema.String })),
          ),
        ),
      }),
    ),
  }),
)

function readViewedPage(session: GithubSession, target: ChangeRequestTarget, after: string | null) {
  return session.query({
    name: 'PullRequestViewedFiles',
    query: pullRequestQuery(
      'PullRequestViewedFiles',
      '$number: Int!, $after: String',
      `files(first: ${VIEWED_PAGE}, after: $after) { ${PAGE_INFO} nodes { path viewerViewedState } }`,
    ),
    variables: { ...repoVariables(target.repository), number: target.number, after },
    schema: ViewedReply,
  })
}

export async function readViewedFiles(session: GithubSession, target: ChangeRequestTarget) {
  const files: ChangeRequestViewedFile[] = []
  let after: string | null = null
  let more = false
  for (let page = 0; page < MAX_VIEWED_PAGES; page++) {
    const reply = await readViewedPage(session, target, after)
    if (!reply.ok) return reply
    const pullRequest = pullRequestOf(session, target, reply.value)
    if (!pullRequest.ok) return pullRequest
    const connection = pullRequest.value.files
    for (const file of nodesOf(connection)) {
      files.push({ path: file.path, viewed: file.viewerViewedState === 'VIEWED' })
    }
    more = connection?.pageInfo.hasNextPage ?? false
    if (!more || connection === null) break
    after = connection.pageInfo.endCursor
  }
  const viewed: ChangeRequestViewedFiles = { files, truncated: more }
  return ok(viewed)
}

function marksMutation(marks: readonly ChangeRequestViewedFile[]) {
  const declarations = marks.map((_mark, index) => `$p${index}: String!`).join(', ')
  const fields = marks
    .map((mark, index) => {
      const field = mark.viewed ? 'markFileAsViewed' : 'unmarkFileAsViewed'
      return `f${index}: ${field}(input: { pullRequestId: $id, path: $p${index} }) { clientMutationId }`
    })
    .join('\n')
  return `mutation SetViewedFiles($id: ID!, ${declarations}) { ${fields} }`
}

export async function writeViewedFiles(
  session: GithubSession,
  target: ChangeRequestTarget,
  marks: readonly ChangeRequestViewedFile[],
) {
  if (marks.length === 0) return ok(null)
  if (marks.length > MAX_MARKS_PER_CALL) {
    return driverFailure(
      'invalid-target',
      `Mark at most ${MAX_MARKS_PER_CALL} files viewed or unviewed at once; this call had ${marks.length}. Nothing was changed.`,
    )
  }
  const pullRequest = await readPullRequestId(session, target)
  if (!pullRequest.ok) return pullRequest
  for (let start = 0; start < marks.length; start += MARKS_PER_MUTATION) {
    const chunk = marks.slice(start, start + MARKS_PER_MUTATION)
    const variables: Record<string, string> = { id: pullRequest.value.id }
    for (const [index, mark] of chunk.entries()) variables[`p${index}`] = mark.path
    const reply = await session.mutate({
      name: 'SetViewedFiles',
      query: marksMutation(chunk),
      variables,
      schema: Schema.Struct(Object.fromEntries(chunk.map((_mark, index) => [`f${index}`, Ack]))),
    })
    if (!reply.ok) return reply
  }
  const outcome: ChangeRequestOutcome<null> = ok(null)
  return outcome
}
