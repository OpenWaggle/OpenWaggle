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
import {
  type ApprovalNote,
  APPROVALS,
  ApprovalsSchema,
  type GitlabApprovals,
  approvalNotes,
  withApprovals,
} from './gitlab-driver-approvals'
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
    Schema.Struct({
      diffHeadSha: Schema.NullOr(Schema.String),
      ...ApprovalsSchema.fields,
      discussions: DiscussionsSchema,
    }),
  ).fields,
})

const ACTIVITY_QUERY = `query MergeRequestActivity($fullPath: ID!, $iid: String!, $first: Int!, $after: String) {
  currentUser { username }
  project(fullPath: $fullPath) { mergeRequest(iid: $iid) { diffHeadSha ${APPROVALS} ${DISCUSSIONS} } }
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
  return ok({ scope, request: request.value })
}

/** The activity read so far, with the approvals the first page named. */
function finished(
  api: GitlabApi,
  collector: ActivityCollector,
  approvals: GitlabApprovals,
  notes: readonly ApprovalNote[],
) {
  return ok(withApprovals(collector.activity(), { host: api.host, approvals, notes }))
}

export async function readActivity(api: GitlabApi, target: ChangeRequestTarget) {
  const collector = new ActivityCollector()
  const notes: ApprovalNote[] = []
  let first: GitlabApprovals | null = null
  let after: string | null = null
  for (let read = 0; read < MAX_PAGES; read += 1) {
    const page = await readPage(api, target, after)
    if (!page.ok) return page
    const { scope, request } = page.value
    first ??= request
    const discussions = nodesOf(request.discussions)
    for (const discussion of discussions) collector.add(toEntry(scope, discussion))
    notes.push(...approvalNotes(discussions))
    if (!request.discussions.pageInfo.hasNextPage) {
      return finished(api, collector, first, notes)
    }
    after = request.discussions.pageInfo.endCursor
  }
  collector.truncated = true
  return first === null ? ok(collector.activity()) : finished(api, collector, first, notes)
}
