import type { SchemaType } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestActivity,
  ChangeRequestComment,
} from '@shared/types/change-request-conversation'
import {
  ActivityReply,
  COMMENT,
  REVIEW,
  THREAD,
  TIMELINE_ITEM,
  TIMELINE_ITEM_TYPES,
  type GithubComment,
  type GithubReview,
  type GithubThread,
  type GithubTimelineItem,
} from './github-driver-activity-schema'
import { toComment, toReview, toThread, toTimelineEvent } from './github-driver-activity-map'
import { type GithubSession, ok, repoVariables } from './github-driver-context'
import { pullRequestOf } from './github-driver-reads'
import { PAGE_INFO } from './github-driver-schemas'

/*
 * A pull request's conversation, review threads and timeline. One query reads the first page of
 * all four connections; each later round asks again only for those with more pages, up to
 * `MAX_ROUNDS`. Whatever is left past that makes the answer `truncated`.
 *
 * GitHub's cursor does not hold its place among items with the same time: on a timeline where a
 * rebase gave many commits one committedDate, the next page starts a few items early, so it lists
 * again some items the last page had and skips as many others (#743 read 2 again and skipped 2 at
 * its first page boundary). The answer keeps each id once, where it was first read, which is
 * where one read of the whole list puts it. A repeat means items were skipped, so it also makes
 * the answer `truncated`.
 */

const PAGE = 100
const THREAD_PAGE = 50
const MAX_ROUNDS = 5

const CONNECTIONS = ['comments', 'reviews', 'reviewThreads', 'timelineItems'] as const
type Connection = (typeof CONNECTIONS)[number]

interface Cursor {
  readonly after: string | null
  readonly more: boolean
}

function activityQuery() {
  const page = (connection: Connection, first: number, extra: string, node: string) => `
    ${connection}(first: ${first}, after: $${connection}After${extra})
      @include(if: $with_${connection}) { ${PAGE_INFO} nodes { ${node} } }`
  return `query PullRequestActivity(
    $owner: String!, $name: String!, $number: Int!,
    ${CONNECTIONS.map((connection) => `$${connection}After: String, $with_${connection}: Boolean!`).join(', ')}
  ) {
    repository(owner: $owner, name: $name) { pullRequest(number: $number) {
      ${page('comments', PAGE, '', COMMENT)}
      ${page('reviews', PAGE, '', REVIEW)}
      ${page('reviewThreads', THREAD_PAGE, '', THREAD)}
      ${page('timelineItems', PAGE, `, itemTypes: [${TIMELINE_ITEM_TYPES}]`, TIMELINE_ITEM)}
    } }
  }`
}

interface Collected {
  comments: GithubComment[]
  reviews: GithubReview[]
  reviewThreads: GithubThread[]
  timelineItems: GithubTimelineItem[]
}

function variablesFor(cursors: Readonly<Record<Connection, Cursor>>) {
  const variables: Record<string, string | boolean | null> = {}
  for (const connection of CONNECTIONS) {
    variables[`${connection}After`] = cursors[connection].after
    variables[`with_${connection}`] = cursors[connection].more
  }
  return variables
}

function present<T>(nodes: readonly (T | null)[] | null) {
  return (nodes ?? []).flatMap((node) => (node === null ? [] : [node]))
}

/** Each node once, where it was first read; a node with no id is kept as it is. */
function firstOfEach<T extends { readonly id?: string }>(nodes: readonly T[]) {
  const seen = new Set<string>()
  return nodes.filter((node) => {
    if (node.id === undefined) return true
    if (seen.has(node.id)) return false
    seen.add(node.id)
    return true
  })
}

function toActivity(read: Collected, truncated: boolean) {
  const collected: Collected = {
    comments: firstOfEach(read.comments),
    reviews: firstOfEach(read.reviews),
    reviewThreads: firstOfEach(read.reviewThreads),
    timelineItems: firstOfEach(read.timelineItems),
  }
  const repeated = CONNECTIONS.some(
    (connection) => collected[connection].length < read[connection].length,
  )
  const conversation: ChangeRequestComment[] = [
    ...collected.comments.map((comment) => toComment(comment, 'comment')),
    ...collected.reviews.map(toReview),
  ].sort((left, right) => left.createdAt.localeCompare(right.createdAt))
  const activity: ChangeRequestActivity = {
    conversation,
    reviewThreads: collected.reviewThreads.map(toThread),
    timeline: collected.timelineItems.flatMap((item) => {
      const event = toTimelineEvent(item)
      return event === null ? [] : [event]
    }),
    truncated:
      truncated ||
      repeated ||
      collected.reviewThreads.some((thread) => {
        return thread.comments.totalCount > present(thread.comments.nodes).length
      }),
  }
  return activity
}

type ActivityPage = NonNullable<
  NonNullable<SchemaType<typeof ActivityReply>['repository']>['pullRequest']
>

/** Adds one round's nodes and moves each connection's cursor. */
function collect(collected: Collected, cursors: Record<Connection, Cursor>, read: ActivityPage) {
  collected.comments.push(...present(read.comments?.nodes ?? null))
  collected.reviews.push(...present(read.reviews?.nodes ?? null))
  collected.reviewThreads.push(...present(read.reviewThreads?.nodes ?? null))
  collected.timelineItems.push(...present(read.timelineItems?.nodes ?? null))
  for (const connection of CONNECTIONS) {
    const info = read[connection]?.pageInfo
    cursors[connection] =
      info === undefined
        ? { after: cursors[connection].after, more: false }
        : { after: info.endCursor, more: info.hasNextPage }
  }
}

export async function readActivity(session: GithubSession, target: ChangeRequestTarget) {
  const start: Cursor = { after: null, more: true }
  const cursors: Record<Connection, Cursor> = {
    comments: start,
    reviews: start,
    reviewThreads: start,
    timelineItems: start,
  }
  const collected: Collected = { comments: [], reviews: [], reviewThreads: [], timelineItems: [] }
  const query = activityQuery()
  for (let round = 0; round < MAX_ROUNDS; round++) {
    if (!CONNECTIONS.some((connection) => cursors[connection].more)) break
    const reply = await session.query({
      name: 'PullRequestActivity',
      query,
      variables: {
        ...repoVariables(target.repository),
        number: target.number,
        ...variablesFor(cursors),
      },
      schema: ActivityReply,
    })
    if (!reply.ok) return reply
    const pullRequest = pullRequestOf(session, target, reply.value)
    if (!pullRequest.ok) return pullRequest
    collect(collected, cursors, pullRequest.value)
  }
  const truncated = CONNECTIONS.some((connection) => cursors[connection].more)
  return ok(toActivity(collected, truncated))
}
