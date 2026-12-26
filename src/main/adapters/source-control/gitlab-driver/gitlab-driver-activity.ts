import { Schema } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestActivity,
  ChangeRequestComment,
  ChangeRequestReviewThread,
  ChangeRequestTimelineEvent,
} from '@shared/types/change-request-conversation'
import type { GitlabApi } from './gitlab-api-client'
import {
  mergeRequestOf,
  mergeRequestReply,
  mergeRequestVariables,
  ok,
} from './gitlab-driver-context'
import {
  type ActivityScope,
  DISCUSSIONS,
  DiscussionsSchema,
  toEntry,
} from './gitlab-driver-activity-map'
import { nodesOf } from './gitlab-driver-schemas'

/*
 * A merge request's activity from its discussions, one GraphQL page of 100 discussions per call,
 * up to `MAX_PAGES` calls. Past that, or when a thread holds more notes than one page, the answer
 * says `truncated`. An id GitLab lists twice across pages is kept once, where first read.
 */

const DISCUSSIONS_PER_PAGE = 100
const MAX_PAGES = 5

const ActivityReply = Schema.Struct({
  currentUser: Schema.NullOr(Schema.Struct({ username: Schema.String })),
  ...mergeRequestReply(
    Schema.Struct({ diffHeadSha: Schema.NullOr(Schema.String), discussions: DiscussionsSchema }),
  ).fields,
})

const ACTIVITY_QUERY = `query MergeRequestActivity($fullPath: ID!, $iid: String!, $first: Int!, $after: String) {
  currentUser { username }
  project(fullPath: $fullPath) { mergeRequest(iid: $iid) { diffHeadSha ${DISCUSSIONS} } }
}`

class ActivityCollector {
  readonly conversation: ChangeRequestComment[] = []
  readonly reviewThreads: ChangeRequestReviewThread[] = []
  readonly timeline: ChangeRequestTimelineEvent[] = []
  private readonly seen = new Set<string>()
  truncated = false

  private fresh(id: string) {
    if (this.seen.has(id)) {
      this.truncated = true
      return false
    }
    this.seen.add(id)
    return true
  }

  add(entry: ReturnType<typeof toEntry>) {
    if (entry === null) return
    if (entry.kind === 'comment' && this.fresh(entry.comment.id)) {
      this.conversation.push(entry.comment)
    }
    if (entry.kind === 'thread' && this.fresh(entry.thread.id)) {
      this.reviewThreads.push(entry.thread)
      if (entry.thread.truncated === true) this.truncated = true
    }
    if (entry.kind === 'events') {
      for (const event of entry.events) {
        if (this.fresh(event.id)) this.timeline.push(event)
      }
    }
  }

  activity() {
    const value: ChangeRequestActivity = {
      conversation: this.conversation,
      reviewThreads: this.reviewThreads,
      timeline: this.timeline,
      truncated: this.truncated,
    }
    return value
  }
}

async function readPage(api: GitlabApi, target: ChangeRequestTarget, after: string | null) {
  const reply = await api.graphql({
    query: ACTIVITY_QUERY,
    variables: { ...mergeRequestVariables(target), first: DISCUSSIONS_PER_PAGE, after },
    schema: ActivityReply,
  })
  if (!reply.ok) return reply
  const request = mergeRequestOf(target, reply.value)
  if (!request.ok) return request
  const scope: ActivityScope = {
    host: api.host,
    viewer: reply.value.currentUser?.username ?? null,
    headCommit: request.value.diffHeadSha,
  }
  return ok({ scope, discussions: request.value.discussions })
}

export async function readActivity(api: GitlabApi, target: ChangeRequestTarget) {
  const collector = new ActivityCollector()
  let after: string | null = null
  for (let read = 0; read < MAX_PAGES; read += 1) {
    const page = await readPage(api, target, after)
    if (!page.ok) return page
    const { scope, discussions } = page.value
    for (const discussion of nodesOf(discussions)) collector.add(toEntry(scope, discussion))
    if (!discussions.pageInfo.hasNextPage) return ok(collector.activity())
    after = discussions.pageInfo.endCursor
  }
  collector.truncated = true
  return ok(collector.activity())
}
