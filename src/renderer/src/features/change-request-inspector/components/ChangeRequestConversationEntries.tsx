import type {
  ChangeRequestComment,
  ChangeRequestReviewThread,
} from '@shared/types/change-request-conversation'
import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Badge, CommentView, type EntryProps } from './ChangeRequestCommentView'
import { ThreadActions } from './ChangeRequestThreadActions'
import { ProviderLinkButton } from './inspector-links'

/** A thread longer than this shows its first comment and its last two until it is expanded. */
const LONG_THREAD = 4
const SHOWN_TAIL = 2

export function ConversationComment(
  props: EntryProps & { readonly comment: ChangeRequestComment },
) {
  return (
    <article className="rounded-lg border border-border px-3 py-2">
      <CommentView {...props} />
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
            <CommentView {...props} comment={comment} />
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
          data-thread-toggle={thread.id}
          data-unresolved={thread.resolved ? undefined : ''}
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
      {open ? <ThreadActions {...props} /> : null}
    </article>
  )
}
