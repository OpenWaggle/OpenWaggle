import { Schema, type SchemaType } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestActivity,
  ChangeRequestComment,
  ChangeRequestReviewThread,
  ChangeRequestTimelineEvent,
  ChangeRequestTimelineKind,
} from '@shared/types/change-request-conversation'
import type { ChangeRequestReviewVerdict } from '@shared/types/change-request-hosted'
import { httpsLink } from '../change-request-driver-support'
import { ok, readPages, repoPath, type SourceSession } from './source-driver-context'
import { pullUrl, isoTime } from './source-driver-pull'
import { pullPath, visiblePull } from './source-driver-reads'
import { isHeld } from './source-driver-schemas'

/*
 * A pull request's conversation, review threads and timeline. The timeline of
 * `GET /issues/{n}` holds the comments, the reviews (a comment with `review` set) and the
 * events, 100 entries a page; line comments in it belong to threads, which
 * `GET /pulls/{n}/comments` answers whole. Past `MAX_TIMELINE_PAGES` pages the answer is
 * `truncated`. Source's events carry no id, so each gets one from its kind, actor and time.
 * A comment screening holds, and a held one's placeholder, is left out (`isHeld`).
 */

const MAX_TIMELINE_PAGES = 5

const TimelineCommentSchema = Schema.Struct({
  id: Schema.Number,
  /** Null for a held comment's placeholder, which says only that one is there. */
  comment: Schema.NullOr(Schema.String),
  author: Schema.NullOr(Schema.String),
  at: Schema.Number,
  updatedAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  review: Schema.optionalKey(Schema.NullOr(Schema.String)),
  path: Schema.optionalKey(Schema.NullOr(Schema.String)),
  replyTo: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  moderation: Schema.optionalKey(Schema.NullOr(Schema.String)),
})
type TimelineComment = SchemaType<typeof TimelineCommentSchema>

const TimelineEventSchema = Schema.Struct({
  event: Schema.String,
  actor: Schema.optionalKey(Schema.NullOr(Schema.String)),
  at: Schema.Number,
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
})
type TimelineEvent = SchemaType<typeof TimelineEventSchema>

const TimelineSchema = Schema.Struct({
  timeline: Schema.Array(Schema.Union([TimelineEventSchema, TimelineCommentSchema])),
  next: Schema.NullOr(Schema.String),
})

const ThreadsSchema = Schema.Array(
  Schema.Struct({
    id: Schema.Number,
    htmlUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
    path: Schema.NullOr(Schema.String),
    side: Schema.optionalKey(Schema.NullOr(Schema.String)),
    line: Schema.NullOr(Schema.Number),
    outdated: Schema.optionalKey(Schema.Boolean),
    resolved: Schema.optionalKey(Schema.Boolean),
    comments: Schema.Array(TimelineCommentSchema),
  }),
)
type SourceThread = SchemaType<typeof ThreadsSchema>[number]

const VERDICTS: ReadonlyMap<string, ChangeRequestReviewVerdict | 'dismissed' | 'pending'> = new Map(
  [
    ['commented', 'comment'],
    ['approved', 'approve'],
    ['changes_requested', 'request-changes'],
    ['dismissed', 'dismissed'],
    ['pending', 'pending'],
  ],
)

const EVENT_KINDS: ReadonlyMap<string, ChangeRequestTimelineKind> = new Map([
  ['head_updated', 'committed'],
  ['force_pushed', 'force-pushed'],
  ['review_requested', 'review-requested'],
  ['labeled', 'labeled'],
  ['unlabeled', 'unlabeled'],
  ['renamed', 'renamed'],
  ['base_changed', 'base-changed'],
  ['ready_for_review', 'ready'],
  ['converted_to_draft', 'draft'],
  ['closed', 'closed'],
  ['reopened', 'reopened'],
  ['merged', 'merged'],
])

/** Screening's own record of a new item, which says nothing a reader needs. */
const SILENT_EVENTS = new Set(['moderated'])

function actor(login: string | null | undefined) {
  return login === null || login === undefined ? null : { login }
}

function toComment(entry: TimelineComment, kind: ChangeRequestComment['kind'], url: string | null) {
  const verdict =
    entry.review === null || entry.review === undefined ? undefined : VERDICTS.get(entry.review)
  const edited = entry.updatedAt ?? null
  const comment: ChangeRequestComment = {
    id: String(entry.id),
    kind,
    author: actor(entry.author),
    body: entry.comment ?? '',
    createdAt: new Date(entry.at).toISOString(),
    editedAt: edited === null || edited === entry.at ? null : isoTime(edited),
    url,
    ...(kind === 'review' ? { reviewVerdict: verdict ?? 'comment' } : {}),
  }
  return comment
}

function eventText(event: TimelineEvent) {
  const labels = (event.labels ?? []).join(', ')
  if (event.event === 'labeled') return `Added ${labels}.`
  if (event.event === 'unlabeled') return `Removed ${labels}.`
  if (EVENT_KINDS.has(event.event)) return null
  return `${event.event.replaceAll('_', ' ')}.`
}

function toEvent(event: TimelineEvent) {
  const value: ChangeRequestTimelineEvent = {
    id: [event.event, event.actor ?? '', event.at, ...(event.labels ?? [])].join(':'),
    kind: EVENT_KINDS.get(event.event) ?? 'other',
    actor: actor(event.actor),
    createdAt: new Date(event.at).toISOString(),
    text: eventText(event),
  }
  return value
}

/** A comment a reader may see: not held by screening, and not a held one's placeholder. */
function isReadable(entry: TimelineComment) {
  return entry.comment !== null && !isHeld(entry)
}

function toThread(thread: SourceThread, commentUrl: (id: number) => string) {
  const comments = thread.comments.filter(isReadable)
  if (comments.length === 0) return []
  const value: ChangeRequestReviewThread = {
    id: String(thread.id),
    path: thread.path,
    line: thread.line,
    side: thread.side === 'old' ? 'left' : 'right',
    resolved: thread.resolved === true,
    outdated: thread.outdated === true,
    comments: comments.map((entry, index) =>
      toComment(
        entry,
        'review-comment',
        index === 0 ? (httpsLink(thread.htmlUrl) ?? commentUrl(entry.id)) : commentUrl(entry.id),
      ),
    ),
  }
  return [value]
}

function isLineComment(entry: TimelineComment) {
  return (entry.path ?? null) !== null || (entry.replyTo ?? null) !== null
}

/** Each id once, where it was first read. */
function unique<T extends { readonly id: string }>(items: readonly T[]) {
  const seen = new Set<string>()
  return items.filter((item) => !seen.has(item.id) && seen.add(item.id) !== undefined)
}

export async function readActivity(session: SourceSession, target: ChangeRequestTarget) {
  const stopped = await visiblePull(session, target)
  if (stopped !== null) return stopped
  const [timeline, threads] = await Promise.all([
    readPages(
      session,
      {
        path: `${repoPath(target.repository)}/issues/${target.number}`,
        schema: TimelineSchema,
      },
      { cursor: null, maxPages: MAX_TIMELINE_PAGES, itemsOf: (page) => page.timeline },
    ),
    session.json({ path: `${pullPath(target)}/comments`, schema: ThreadsSchema }),
  ])
  if (!timeline.ok) return timeline
  if (!threads.ok) return threads
  const page = pullUrl(target.repository, target.number)
  const commentUrl = (id: number) => `${page}#comment-${id}`
  const conversation: ChangeRequestComment[] = []
  const events: ChangeRequestTimelineEvent[] = []
  for (const entry of timeline.value.items) {
    if ('event' in entry) {
      if (!SILENT_EVENTS.has(entry.event)) events.push(toEvent(entry))
      continue
    }
    if (isLineComment(entry) || !isReadable(entry)) continue
    const kind = (entry.review ?? null) === null ? 'comment' : 'review'
    conversation.push(toComment(entry, kind, commentUrl(entry.id)))
  }
  const activity: ChangeRequestActivity = {
    conversation: unique(conversation),
    reviewThreads: unique(threads.value.flatMap((thread) => toThread(thread, commentUrl))),
    timeline: unique(events),
    truncated: timeline.value.next !== null,
  }
  return ok(activity)
}
