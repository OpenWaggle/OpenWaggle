import type {
  ChangeRequestComment,
  ChangeRequestReviewThread,
} from '@shared/types/change-request-conversation'
import { ChevronRight } from 'lucide-react'
import { use, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { inspectorTime, relativeInspectorTime } from '../model/change-request-time'
import { type InspectorContext, ProviderLinkButton } from './inspector-links'
import { InspectorMarkdownContext } from './inspector-markdown'

/** A thread longer than this shows its first comment and its last two until it is expanded. */
const LONG_THREAD = 4
const SHOWN_TAIL = 2

interface EntryProps {
  readonly context: InspectorContext
  readonly site: string
  readonly now: number
}

function verdictBadge(comment: ChangeRequestComment) {
  if (comment.kind !== 'review') return null
  if (comment.reviewVerdict === 'approve') return { label: 'Approved', tone: 'text-success' }
  if (comment.reviewVerdict === 'request-changes') {
    return { label: 'Requested changes', tone: 'text-error-text' }
  }
  if (comment.reviewVerdict === 'dismissed') return { label: 'Dismissed', tone: 'text-neutral' }
  return { label: 'Reviewed', tone: 'text-text-tertiary' }
}

function Badge({ label, tone }: { readonly label: string; readonly tone: string }) {
  return <span className={cn('rounded border border-border px-1 text-xs', tone)}>{label}</span>
}

function CommentHead({
  comment,
  context,
  site,
  now,
}: EntryProps & { readonly comment: ChangeRequestComment }) {
  const login = comment.author?.login ?? 'Someone'
  const time = (context.relativeTimes === true ? relativeInspectorTime : inspectorTime)(
    Date.parse(comment.createdAt),
    now,
  )
  const badge = verdictBadge(comment)
  return (
    <div className="flex min-h-6 min-w-0 items-center gap-x-2 text-xs text-text-tertiary">
      <span
        aria-hidden="true"
        className="flex size-5 shrink-0 items-center justify-center rounded-full bg-bg-hover text-xs text-text-secondary uppercase"
      >
        {login.slice(0, 1)}
      </span>
      {/* In a narrow pane the badges and time wrap below the name instead of cutting it. */}
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
        <span className="min-w-0 truncate font-semibold text-text-primary" title={login}>
          {login}
        </span>
        <span className="flex shrink-0 items-center gap-x-2">
          {comment.author?.isBot === true ? <Badge label="Bot" tone="text-text-tertiary" /> : null}
          {badge ? <Badge label={badge.label} tone={badge.tone} /> : null}
          <time className="tabular-nums" dateTime={time.iso} title={time.title}>
            {time.label}
          </time>
          {comment.editedAt === null ? null : <span>edited</span>}
        </span>
      </span>
      {comment.url ? (
        <ProviderLinkButton
          ownerKey={context.ownerKey}
          url={comment.url}
          label={`Open ${login}'s ${comment.kind === 'review' ? 'review' : 'comment'} on ${site}`}
        />
      ) : null}
    </div>
  )
}

function CommentBody({ body }: { readonly body: string }) {
  const markdown = use(InspectorMarkdownContext)
  if (body.trim().length === 0) return null
  return <div className="mt-1 pl-7">{markdown(body)}</div>
}

export function ConversationComment(
  props: EntryProps & { readonly comment: ChangeRequestComment },
) {
  return (
    <article className="rounded-lg border border-border px-3 py-2">
      <CommentHead {...props} />
      <CommentBody body={props.comment.body} />
    </article>
  )
}

function threadPlace(thread: ChangeRequestReviewThread) {
  if (thread.path === null) return 'Thread'
  return thread.line === null ? thread.path : `${thread.path}:${String(thread.line)}`
}

function ThreadComments(props: EntryProps & { readonly thread: ChangeRequestReviewThread }) {
  const comments = props.thread.comments
  const [showAll, setShowAll] = useState(false)
  const hidden = !showAll && comments.length > LONG_THREAD ? comments.length - 1 - SHOWN_TAIL : 0
  const shown = hidden > 0 ? [comments[0], ...comments.slice(-SHOWN_TAIL)] : comments
  return (
    <ol className="divide-y divide-border border-t border-border">
      {shown.map((comment, index) =>
        comment === undefined ? null : (
          <li key={comment.id} className="px-3 py-2">
            <CommentHead {...props} comment={comment} />
            <CommentBody body={comment.body} />
            {index === 0 && hidden > 0 ? (
              <Button
                variant="link"
                size="none"
                className="mt-2 ml-7 text-xs"
                onClick={() => setShowAll(true)}
              >
                Show {hidden} more {hidden === 1 ? 'reply' : 'replies'}
              </Button>
            ) : null}
          </li>
        ),
      )}
    </ol>
  )
}

export function ConversationThread(
  props: EntryProps & { readonly thread: ChangeRequestReviewThread },
) {
  const { thread } = props
  // A resolved thread is settled, so it starts folded; an open one is the work left.
  const [open, setOpen] = useState(!thread.resolved)
  const place = threadPlace(thread)
  const count = thread.comments.length
  const firstUrl = thread.comments[0]?.url ?? null
  return (
    <article className="rounded-lg border border-border">
      <div className="flex min-w-0 items-center gap-1 pr-1">
        <Button
          variant="unstyled"
          className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs hover:bg-bg-hover"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight
            className={cn('size-3.5 shrink-0 text-text-tertiary', open && 'rotate-90')}
            aria-hidden="true"
          />
          {/* The place keeps 8rem; in a narrow pane its marks wrap below it. */}
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
            <span className="min-w-32 flex-1 truncate font-mono text-text-secondary" title={place}>
              {place}
            </span>
            <span className="flex shrink-0 items-center gap-x-2">
              {thread.resolved ? <Badge label="Resolved" tone="text-text-tertiary" /> : null}
              {thread.outdated ? <Badge label="Outdated" tone="text-text-tertiary" /> : null}
              <span className="tabular-nums text-text-tertiary">
                {count} {count === 1 ? 'comment' : 'comments'}
              </span>
            </span>
          </span>
        </Button>
        {firstUrl ? (
          <ProviderLinkButton
            ownerKey={props.context.ownerKey}
            url={firstUrl}
            label={`Open the thread on ${place} on ${props.site}`}
          />
        ) : null}
      </div>
      {open && props.context.threadContext ? props.context.threadContext(thread) : null}
      {open ? <ThreadComments {...props} /> : null}
      {open && thread.truncated === true ? (
        <p className="border-t border-border px-3 py-2 text-xs text-text-tertiary">
          This thread has more comments on {props.site}.
        </p>
      ) : null}
    </article>
  )
}
