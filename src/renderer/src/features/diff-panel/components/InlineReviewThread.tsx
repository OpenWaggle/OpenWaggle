import type { ChangeRequestReviewThread } from '@shared/types/change-request-conversation'
import { Check, MessageSquare, RotateCcw, Send } from 'lucide-react'
import type { CSSProperties } from 'react'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Textarea } from '@/shared/ui/Textarea'
import type { ThreadActionResult } from '../hooks/useInlineChangeRequestThreads'

interface InlineReviewThreadProps {
  readonly thread: ChangeRequestReviewThread
  readonly canReply: boolean
  readonly canResolve: boolean
  readonly onReply?: (threadId: string, body: string) => Promise<ThreadActionResult>
  readonly onToggleResolve?: (threadId: string, resolved: boolean) => Promise<ThreadActionResult>
  readonly onAskAgent?: (thread: ChangeRequestReviewThread) => void
}

const REPLY_ROWS = 2
const THREAD_WIDTH_STYLE: CSSProperties & { '--diff-comment-width': string } = {
  '--diff-comment-width': 'min(42rem, calc(100cqw - 3rem))',
}

function formatShortTime(iso: string) {
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return ''
  return new Date(parsed).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function ThreadMessages({ thread }: { readonly thread: ChangeRequestReviewThread }) {
  return (
    <div className="divide-y divide-border/70">
      {thread.comments.map((comment) => {
        const author = comment.author?.login ?? 'reviewer'
        const time = formatShortTime(comment.createdAt)
        return (
          <div key={comment.id} className="px-3 py-2">
            <div className="mb-1 flex items-center gap-1.5 text-xs">
              <MessageSquare className="size-3 shrink-0 text-accent" aria-hidden="true" />
              <span className="font-medium text-text-primary">@{author}</span>
              {time ? <span className="text-text-muted">{time}</span> : null}
              {thread.outdated ? (
                <span className="rounded-sm bg-bg-tertiary px-1 text-text-tertiary">Outdated</span>
              ) : null}
              {thread.resolved ? (
                <span className="rounded-sm bg-bg-tertiary px-1 text-success">Resolved</span>
              ) : null}
            </div>
            <p className="whitespace-pre-wrap break-words text-xs text-text-secondary">
              {comment.body}
            </p>
          </div>
        )
      })}
    </div>
  )
}

function ThreadReplyBox({
  value,
  submitting,
  onChange,
  onSubmit,
  onCancel,
}: {
  readonly value: string
  readonly submitting: boolean
  readonly onChange: (next: string) => void
  readonly onSubmit: () => void
  readonly onCancel: () => void
}) {
  return (
    <div className="flex flex-col gap-2 border-t border-border px-3 py-2">
      <Textarea
        autoFocus
        aria-label="Reply to review comment"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Write a reply…"
        rows={REPLY_ROWS}
        className="text-xs"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
            return
          }
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            onSubmit()
          }
        }}
      />
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="xs" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="unstyled"
          type="button"
          disabled={submitting || value.trim().length === 0}
          onClick={onSubmit}
          className="h-6 rounded-md border border-accent bg-diff-stage-bg px-2.5 text-xs font-medium text-accent transition-opacity disabled:opacity-40"
        >
          {submitting ? 'Replying…' : 'Reply'}
        </Button>
      </div>
    </div>
  )
}

function resolveButtonLabel(resolved: boolean, resolving: boolean) {
  if (resolving) return resolved ? 'Reopening…' : 'Resolving…'
  return resolved ? 'Reopen' : 'Resolve'
}

/**
 * Renders an existing remote PR/MR review thread inline on a diff line.
 *
 * Reply remains available after every submitted reply so a reviewer can send multiple sequential
 * replies on the same thread without reloading or re-opening the panel.
 */
export function InlineReviewThread({
  thread,
  canReply,
  canResolve,
  onReply,
  onToggleResolve,
  onAskAgent,
}: InlineReviewThreadProps) {
  const [replyOpen, setReplyOpen] = useState(false)
  const [replyBody, setReplyBody] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const allowReply = canReply && thread.viewerCanReply !== false && onReply !== undefined
  const allowResolve =
    canResolve && thread.viewerCanResolve !== false && onToggleResolve !== undefined

  async function handleSubmitReply() {
    if (!allowReply || submitting) return
    const trimmed = replyBody.trim()
    if (trimmed.length === 0) return
    setSubmitting(true)
    setError(null)
    try {
      const result = await onReply(thread.id, trimmed)
      if (!result.ok) {
        setError(result.error ?? 'Failed to post reply.')
        return
      }
      setReplyBody('')
      setReplyOpen(false)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleResolve() {
    if (!allowResolve || resolving) return
    setResolving(true)
    setError(null)
    try {
      const result = await onToggleResolve(thread.id, !thread.resolved)
      if (!result.ok) setError(result.error ?? 'Failed to update thread.')
    } finally {
      setResolving(false)
    }
  }

  return (
    <div
      data-inline-review-thread={thread.id}
      className="sticky left-0 flex w-(--diff-comment-width) flex-col border-y border-border bg-diff-header-bg font-sans"
      style={THREAD_WIDTH_STYLE}
    >
      <ThreadMessages thread={thread} />
      {replyOpen ? (
        <ThreadReplyBox
          value={replyBody}
          submitting={submitting}
          onChange={setReplyBody}
          onSubmit={() => void handleSubmitReply()}
          onCancel={() => {
            setReplyOpen(false)
            setError(null)
          }}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5 border-t border-border/80 px-2.5 py-1.5">
        {allowReply ? (
          <Button
            variant="ghost"
            size="xs"
            aria-expanded={replyOpen}
            onClick={() => {
              setError(null)
              setReplyOpen((open) => !open)
            }}
          >
            Reply
          </Button>
        ) : null}
        {onAskAgent ? (
          <Button
            variant="ghost"
            size="xs"
            leftIcon={<Send className="size-3" aria-hidden="true" />}
            onClick={() => onAskAgent(thread)}
          >
            Send to agent
          </Button>
        ) : null}
        {allowResolve ? (
          <Button
            variant="ghost"
            size="xs"
            disabled={resolving}
            leftIcon={
              thread.resolved ? (
                <RotateCcw className="size-3" aria-hidden="true" />
              ) : (
                <Check className="size-3" aria-hidden="true" />
              )
            }
            onClick={() => void handleToggleResolve()}
          >
            {resolveButtonLabel(thread.resolved, resolving)}
          </Button>
        ) : null}
        {error ? (
          <span role="alert" className="ml-auto text-xs text-error-text">
            {error}
          </span>
        ) : null}
      </div>
    </div>
  )
}
