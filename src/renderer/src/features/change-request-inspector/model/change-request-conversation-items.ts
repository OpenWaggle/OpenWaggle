import type {
  ChangeRequestActivity,
  ChangeRequestComment,
  ChangeRequestReviewThread,
  ChangeRequestTimelineEvent,
} from '@shared/types/change-request-conversation'

/*
 * The Conversation tab's entries: comments, reviews and review threads, oldest first, and on the
 * Pull requests page the timeline's events (pushes, labels, renames) among them.
 */

export type ConversationItem =
  | {
      readonly kind: 'comment'
      readonly id: string
      readonly at: number
      readonly comment: ChangeRequestComment
    }
  | {
      readonly kind: 'thread'
      readonly id: string
      readonly at: number
      readonly thread: ChangeRequestReviewThread
    }
  | {
      readonly kind: 'event'
      readonly id: string
      readonly at: number
      readonly event: ChangeRequestTimelineEvent
    }

function timeOf(iso: string | undefined) {
  const parsed = iso === undefined ? Number.NaN : Date.parse(iso)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * A review with no text that neither approved nor asked for changes is the wrapper GitHub makes
 * around line comments; its threads already show them.
 */
function saysSomething(comment: ChangeRequestComment) {
  if (comment.kind !== 'review' || comment.body.trim().length > 0) return true
  return comment.reviewVerdict === 'approve' || comment.reviewVerdict === 'request-changes'
}

function timelineItems(activity: ChangeRequestActivity) {
  return activity.timeline.map((event) => {
    const item: ConversationItem = {
      kind: 'event',
      id: `event:${event.id}`,
      at: timeOf(event.createdAt),
      event,
    }
    return item
  })
}

/** With `timeline`, the timeline's events join the comments and threads. */
export function conversationItems(
  activity: ChangeRequestActivity,
  options: { readonly timeline?: boolean } = {},
) {
  const comments = activity.conversation.filter(saysSomething).map((comment) => {
    const item: ConversationItem = {
      kind: 'comment',
      id: `comment:${comment.id}`,
      at: timeOf(comment.createdAt),
      comment,
    }
    return item
  })
  const threads = activity.reviewThreads.map((thread) => {
    const item: ConversationItem = {
      kind: 'thread',
      id: `thread:${thread.id}`,
      at: timeOf(thread.comments[0]?.createdAt),
      thread,
    }
    return item
  })
  const events = options.timeline === true ? timelineItems(activity) : []
  return [...comments, ...threads, ...events].sort(
    (left, right) => left.at - right.at || left.id.localeCompare(right.id),
  )
}

export function unresolvedThreadCount(activity: ChangeRequestActivity) {
  return activity.reviewThreads.filter((thread) => !thread.resolved).length
}
