import { Schema, type SchemaType } from '@shared/schema'
import type { IssueFixedBy } from '@shared/types/issue-tracker'

const FixedByNodeSchema = Schema.NullOr(
  Schema.Struct({
    url: Schema.String,
    number: Schema.Number,
    title: Schema.String,
    state: Schema.String,
    isDraft: Schema.Boolean,
    merged: Schema.Boolean,
  }),
)

export const FixedByReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      issue: Schema.NullOr(
        Schema.Struct({
          closedByPullRequestsReferences: Schema.NullOr(
            Schema.Struct({ nodes: Schema.NullOr(Schema.Array(FixedByNodeSchema)) }),
          ),
        }),
      ),
    }),
  ),
})

const MAX_FIXED_BY = 5

function mapFixedByState(node: NonNullable<SchemaType<typeof FixedByNodeSchema>>) {
  const state: IssueFixedBy['state'] = node.merged
    ? 'merged'
    : node.state.toUpperCase() === 'CLOSED'
      ? 'closed'
      : node.isDraft
        ? 'draft'
        : 'open'
  return state
}

/** The pull requests that will close an issue, newest first, at most five; an empty list is no key. */
export function mapFixedBy(reply: SchemaType<typeof FixedByReply>) {
  const nodes = reply.repository?.issue?.closedByPullRequestsReferences?.nodes ?? []
  const mapped: readonly IssueFixedBy[] = nodes
    .flatMap((node) => (node === null ? [] : [node]))
    .toSorted((a, b) => b.number - a.number)
    .slice(0, MAX_FIXED_BY)
    .map((node) => ({
      url: node.url,
      number: node.number,
      title: node.title,
      state: mapFixedByState(node),
    }))
  return mapped
}
