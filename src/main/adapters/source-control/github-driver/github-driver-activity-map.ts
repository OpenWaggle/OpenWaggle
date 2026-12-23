import {
  type ChangeRequestComment,
  type ChangeRequestReaction,
  type ChangeRequestReactionContent,
  type ChangeRequestReviewThread,
  type ChangeRequestTimelineEvent,
  type ChangeRequestTimelineKind,
} from '@shared/types/change-request-conversation'
import type {
  GithubComment,
  GithubReview,
  GithubThread,
  GithubTimelineItem,
} from './github-driver-activity-schema'
import { nodesOf, toActor } from './github-driver-schemas'

/* GitHub's comments, reviews, threads and timeline items in the contract's shapes. */

const REACTIONS: ReadonlyMap<string, ChangeRequestReactionContent> = new Map([
  ['THUMBS_UP', 'thumbs-up'],
  ['THUMBS_DOWN', 'thumbs-down'],
  ['LAUGH', 'laugh'],
  ['HOORAY', 'hooray'],
  ['CONFUSED', 'confused'],
  ['HEART', 'heart'],
  ['ROCKET', 'rocket'],
  ['EYES', 'eyes'],
])

/** The contract's reaction as GitHub's `ReactionContent`. */
export const GITHUB_REACTION_CONTENT: Readonly<Record<ChangeRequestReactionContent, string>> = {
  'thumbs-up': 'THUMBS_UP',
  'thumbs-down': 'THUMBS_DOWN',
  laugh: 'LAUGH',
  hooray: 'HOORAY',
  confused: 'CONFUSED',
  heart: 'HEART',
  rocket: 'ROCKET',
  eyes: 'EYES',
}

const REVIEW_VERDICTS: ReadonlyMap<
  string,
  NonNullable<ChangeRequestComment['reviewVerdict']>
> = new Map([
  ['APPROVED', 'approve'],
  ['CHANGES_REQUESTED', 'request-changes'],
  ['COMMENTED', 'comment'],
  ['DISMISSED', 'dismissed'],
  ['PENDING', 'pending'],
])

function toReactions(groups: GithubComment['reactionGroups']) {
  return (groups ?? []).flatMap((group) => {
    const content = REACTIONS.get(group.content)
    if (content === undefined || group.reactors.totalCount === 0) return []
    const reaction: ChangeRequestReaction = {
      content,
      count: group.reactors.totalCount,
      viewerReacted: group.viewerHasReacted,
    }
    return [reaction]
  })
}

export function toComment(comment: GithubComment, kind: ChangeRequestComment['kind']) {
  const value: ChangeRequestComment = {
    id: comment.id,
    kind,
    author: toActor(comment.author),
    body: comment.body,
    createdAt: comment.createdAt,
    editedAt: comment.lastEditedAt,
    url: comment.url ?? null,
    reactions: toReactions(comment.reactionGroups),
    ...(comment.viewerCanUpdate === undefined ? {} : { viewerCanEdit: comment.viewerCanUpdate }),
  }
  return value
}

export function toReview(review: GithubReview) {
  const verdict = REVIEW_VERDICTS.get(review.state)
  const value: ChangeRequestComment = {
    ...toComment(review, 'review'),
    createdAt: review.submittedAt ?? review.createdAt,
    ...(verdict === undefined ? {} : { reviewVerdict: verdict }),
  }
  return value
}

export function toThread(thread: GithubThread) {
  const comments = nodesOf(thread.comments).map((comment) => toComment(comment, 'review-comment'))
  const value: ChangeRequestReviewThread = {
    id: thread.id,
    path: thread.path,
    // GitHub drops `line` once the line left the diff, which `isOutdated` reports.
    line: thread.line ?? thread.originalLine,
    side: thread.diffSide === 'LEFT' ? 'left' : 'right',
    resolved: thread.isResolved,
    outdated: thread.isOutdated,
    comments,
    truncated: thread.comments.totalCount > comments.length,
    viewerCanResolve: thread.isResolved ? thread.viewerCanUnresolve : thread.viewerCanResolve,
    viewerCanReply: thread.viewerCanReply,
  }
  return value
}

type TimelineText = (item: GithubTimelineItem) => string | null

const TIMELINE: Readonly<
  Record<string, { readonly kind: ChangeRequestTimelineKind; readonly text: TimelineText }>
> = {
  PullRequestCommit: {
    kind: 'committed',
    text: (item) =>
      item.commit
        ? `Added commit ${item.commit.abbreviatedOid}: ${item.commit.messageHeadline ?? ''}`.trim()
        : null,
  },
  HeadRefForcePushedEvent: {
    kind: 'force-pushed',
    text: (item) =>
      `Force-pushed the branch from ${item.beforeCommit?.abbreviatedOid ?? 'an earlier commit'} to ${item.afterCommit?.abbreviatedOid ?? 'a new commit'}`,
  },
  ReviewRequestedEvent: {
    kind: 'review-requested',
    text: (item) => {
      const who = item.requestedReviewer?.combinedSlug ?? item.requestedReviewer?.login
      return who === undefined ? 'Requested a review' : `Requested a review from ${who}`
    },
  },
  LabeledEvent: {
    kind: 'labeled',
    text: (item) => (item.label ? `Added the label ${item.label.name}` : null),
  },
  UnlabeledEvent: {
    kind: 'unlabeled',
    text: (item) => (item.label ? `Removed the label ${item.label.name}` : null),
  },
  RenamedTitleEvent: {
    kind: 'renamed',
    text: (item) =>
      `Changed the title from "${item.previousTitle ?? ''}" to "${item.currentTitle ?? ''}"`,
  },
  BaseRefChangedEvent: {
    kind: 'base-changed',
    text: (item) =>
      `Changed the base branch from ${item.previousRefName ?? '?'} to ${item.currentRefName ?? '?'}`,
  },
  ReadyForReviewEvent: { kind: 'ready', text: () => 'Marked the pull request ready for review' },
  ConvertToDraftEvent: { kind: 'draft', text: () => 'Converted the pull request to a draft' },
  ClosedEvent: { kind: 'closed', text: () => 'Closed the pull request' },
  ReopenedEvent: { kind: 'reopened', text: () => 'Reopened the pull request' },
  MergedEvent: {
    kind: 'merged',
    text: (item) =>
      `Merged ${item.commit?.abbreviatedOid ?? 'the pull request'} into ${item.mergeRefName ?? 'the base branch'}`,
  },
}

/** A commit has no actor of its own: its author's account stands in, when GitHub knows it. */
function timelineActor(item: GithubTimelineItem) {
  if (item.__typename !== 'PullRequestCommit') return toActor(item.actor ?? null)
  const user = item.commit?.author?.user ?? null
  return user === null ? null : toActor({ login: user.login, avatarUrl: user.avatarUrl ?? null })
}

export function toTimelineEvent(item: GithubTimelineItem) {
  const entry = TIMELINE[item.__typename]
  const createdAt =
    item.__typename === 'PullRequestCommit' ? item.commit?.committedDate : item.createdAt
  if (item.id === undefined || createdAt === undefined || createdAt === null) return null
  const event: ChangeRequestTimelineEvent = {
    id: item.id,
    kind: entry?.kind ?? 'other',
    actor: timelineActor(item),
    createdAt,
    text: entry?.text(item) ?? null,
  }
  return event
}
