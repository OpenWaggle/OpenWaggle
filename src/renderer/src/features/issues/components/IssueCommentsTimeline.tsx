import type { IssuePageDetail } from '@shared/types/issue-page'
import type { IssueComment } from '@shared/types/issue-tracker'
import { Loader2, Pencil } from 'lucide-react'
import { useState } from 'react'
import { useIssueComments } from '@/queries/issue-page'
import { useIssueWrite } from '@/queries/issue-page-writes'
import { composerKeyDown } from '@/shared/lib/composer-keys'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { Textarea } from '@/shared/ui/Textarea'
import { formatIssueUpdatedAt, trackerDisplayName } from '../lib/issue-presentation'
import { IssueCommentComposer } from './IssueCommentComposer'
import { IssueMarkdown } from './IssueMarkdown'
import { IssueReactions } from './IssueReactions'

const EDIT_ROWS = 3
const MAX_COMMENT_LENGTH = 65_536

function IssueCommentEditForm({
  url,
  comment,
  onClose,
}: {
  readonly url: string
  readonly comment: IssueComment
  readonly onClose: () => void
}) {
  const { write, pending } = useIssueWrite(url)
  const [body, setBody] = useState(comment.body)
  const [failure, setFailure] = useState<string | null>(null)

  async function save() {
    if (body.trim() === '' || pending) return
    if (body === comment.body) {
      onClose()
      return
    }
    setFailure(null)
    const result = await write({ action: 'edit-comment', commentId: comment.id, body })
    if (result.status === 'done') {
      onClose()
      return
    }
    if (result.status !== 'cancelled') setFailure(result.message)
  }

  return (
    <form
      aria-label="Edit comment"
      className="flex min-w-0 flex-col gap-2"
      onKeyDown={composerKeyDown({
        save: () => void save(),
        cancel: () => {
          if (!pending) onClose()
        },
      })}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <Textarea
        aria-label="Comment text"
        rows={EDIT_ROWS}
        scrollbar="visible"
        maxLength={MAX_COMMENT_LENGTH}
        value={body}
        readOnly={pending}
        onChange={(event) => setBody(event.target.value)}
      />
      {failure === null ? null : (
        <p role="alert" className="text-xs text-error-text">
          {failure}
        </p>
      )}
      <div className="flex items-center justify-end gap-1.5">
        <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="xs" disabled={pending || body.trim() === ''}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  )
}

function IssueCommentCard({
  url,
  site,
  comment,
  canEditComment,
  canReact,
  canReadImages,
}: {
  readonly url: string
  readonly site: string
  readonly comment: IssueComment
  readonly canEditComment: boolean
  readonly canReact: boolean
  readonly canReadImages: boolean
}) {
  const [editing, setEditing] = useState(false)
  const created = formatIssueUpdatedAt(comment.createdAt)
  const editable = comment.viewerCanUpdate && canEditComment

  return (
    <article className="rounded-lg border border-border px-3 py-2">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-text-tertiary">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className="flex size-4 shrink-0 items-center justify-center rounded-full bg-bg-tertiary text-xs font-medium text-text-primary"
          >
            {(comment.author?.login ?? '?').charAt(0).toUpperCase()}
          </span>
          <span className="truncate font-semibold text-text-primary">
            {comment.author?.login ?? 'Unknown'}
          </span>
          {created === null ? null : (
            <time dateTime={created.iso} title={created.title}>
              {formatCompactRelativeTime(created.time)}
            </time>
          )}
        </div>
        {editable && !editing ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Edit comment"
            title="Edit comment"
            onClick={() => setEditing(true)}
          >
            <Pencil className="size-3.5" aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      {editing ? (
        <IssueCommentEditForm url={url} comment={comment} onClose={() => setEditing(false)} />
      ) : (
        <>
          <IssueMarkdown
            className="max-w-none"
            imageSubject={{
              url,
              site,
              subjectId: comment.id,
              readable: canReadImages,
            }}
          >
            {comment.body}
          </IssueMarkdown>
          <div className="mt-2.5">
            <IssueReactions
              url={url}
              subjectId={comment.id}
              reactions={comment.reactions}
              canReact={canReact}
            />
          </div>
        </>
      )}
    </article>
  )
}

function IssueCommentsPageBlock({
  url,
  site,
  cursor,
  canEditComment,
  canReact,
  canReadImages,
}: {
  readonly url: string
  readonly site: string
  readonly cursor: string | null
  readonly canEditComment: boolean
  readonly canReact: boolean
  readonly canReadImages: boolean
}) {
  const { outcome } = useIssueComments(url, cursor, true)
  const [loadMore, setLoadMore] = useState(false)

  if (outcome === null) {
    return (
      <output
        aria-live="polite"
        className="flex items-center gap-2 py-2 text-xs text-text-tertiary"
      >
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
        Loading comments…
      </output>
    )
  }

  if (!outcome.ok) {
    return (
      <p role="alert" className="rounded-md border border-border px-3 py-2 text-xs text-error-text">
        {outcome.message}
      </p>
    )
  }

  const { items, nextCursor } = outcome.value

  return (
    <>
      {items.map((comment) => (
        <IssueCommentCard
          key={comment.id}
          url={url}
          site={site}
          comment={comment}
          canEditComment={canEditComment}
          canReact={canReact}
          canReadImages={canReadImages}
        />
      ))}
      {nextCursor !== null ? (
        loadMore ? (
          <IssueCommentsPageBlock
            url={url}
            site={site}
            cursor={nextCursor}
            canEditComment={canEditComment}
            canReact={canReact}
            canReadImages={canReadImages}
          />
        ) : (
          <div className="flex justify-center pt-1">
            <Button variant="secondary" size="xs" onClick={() => setLoadMore(true)}>
              Load more comments
            </Button>
          </div>
        )
      ) : null}
    </>
  )
}

export function IssueCommentsTimeline({ page }: { readonly page: IssuePageDetail }) {
  const { detail, capabilities, permissions } = page
  if (!capabilities.comments) return null
  const canComment = permissions?.canComment ?? true

  return (
    <section aria-label="Comments" className="flex flex-col gap-2">
      <h3 className="sr-only">
        Comments {detail.commentCount > 0 ? `(${String(detail.commentCount)})` : ''}
      </h3>
      <IssueCommentsPageBlock
        url={detail.url}
        site={trackerDisplayName(detail.tracker)}
        cursor={null}
        canEditComment={capabilities.editComment}
        canReact={capabilities.reactions}
        canReadImages={capabilities.images}
      />
      {canComment && !detail.locked ? <IssueCommentComposer url={detail.url} /> : null}
      {detail.locked ? (
        <p className="rounded-md border border-border px-3 py-2 text-xs text-text-tertiary">
          This conversation is locked.
        </p>
      ) : null}
    </section>
  )
}
