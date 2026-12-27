import type { ChangeRequestComment } from '@shared/types/change-request-conversation'
import { Pencil } from 'lucide-react'
import { type ReactNode, use, useRef, useState } from 'react'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { inspectorTime, relativeInspectorTime } from '../model/change-request-time'
import { ChangeRequestComposer } from './ChangeRequestComposer'
import { subjectImages } from './ChangeRequestMarkdownImage'
import { ChangeRequestReactions } from './ChangeRequestReactions'
import { type InspectorContext, ProviderLinkButton } from './inspector-links'
import { InspectorMarkdownContext } from './inspector-markdown'
import type { ChangeRequestAbilities } from './use-change-request-abilities'

/** What every entry of the conversation takes from the tab. */
export interface EntryProps {
  readonly url: string
  readonly context: InspectorContext
  readonly abilities: ChangeRequestAbilities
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

function nounOf(comment: ChangeRequestComment) {
  return comment.kind === 'review' ? 'review' : 'comment'
}

export function Badge({ label, tone }: { readonly label: string; readonly tone: string }) {
  return <span className={cn('rounded border border-border px-1 text-xs', tone)}>{label}</span>
}

function CommentHead({
  comment,
  context,
  site,
  now,
  editControl,
}: EntryProps & {
  readonly comment: ChangeRequestComment
  /** Edit, for the person's own comment where the host allows it. */
  readonly editControl: ReactNode
}) {
  const login = comment.author?.login ?? 'Someone'
  const time = (context.relativeTimes === true ? relativeInspectorTime : inspectorTime)(
    Date.parse(comment.createdAt),
    now,
  )
  const badge = verdictBadge(comment)
  const noun = nounOf(comment)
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
      {editControl}
      {comment.url ? (
        <ProviderLinkButton
          ownerKey={context.ownerKey}
          url={comment.url}
          label={`Open ${login}'s ${noun} on ${site}`}
        />
      ) : null}
    </div>
  )
}

function CommentBody(props: EntryProps & { readonly comment: ChangeRequestComment }) {
  const markdown = use(InspectorMarkdownContext)
  const { comment, url, site } = props
  if (comment.body.trim().length === 0) return null
  return (
    <div className="mt-1 pl-7">
      {markdown(
        comment.body,
        subjectImages(
          { url, subjectId: comment.id, page: comment.url ?? url, site },
          props.abilities.images,
        ),
      )}
    </div>
  )
}

/** Reactions, and the place a later story fills beside them (`InspectorContext.commentActions`). */
function CommentFooter(props: EntryProps & { readonly comment: ChangeRequestComment }) {
  const { comment, abilities, context, url } = props
  const reactions = comment.reactions ?? []
  const actions = context.commentActions?.(comment) ?? null
  // An entry that takes no reaction, such as a GitLab approval, gets no reaction button.
  const canReact = abilities.reactions && comment.viewerCanReact !== false
  if (!canReact && !reactions.some((r) => r.count > 0) && actions === null) return null
  return (
    <div className="mt-1.5 flex min-w-0 flex-wrap items-start gap-1 pl-7">
      <ChangeRequestReactions
        url={url}
        subjectId={comment.id}
        reactions={reactions}
        canReact={canReact}
      />
      {actions}
    </div>
  )
}

/**
 * One comment: who wrote it and when, its text, its reactions and, for the person's own comment
 * where the host allows it, Edit. Escape or Cancel leaves the edit and gives focus back to Edit.
 */
export function CommentView(props: EntryProps & { readonly comment: ChangeRequestComment }) {
  const { comment, url, abilities } = props
  const [editing, setEditing] = useState(false)
  const editButton = useRef<HTMLButtonElement>(null)
  const { write } = useChangeRequestWrite(url)
  const canEdit = abilities.editComment && comment.viewerCanEdit === true
  const stopEditing = () => {
    setEditing(false)
    editButton.current?.focus()
  }
  const editLabel = `Edit this ${nounOf(comment)}`
  const editControl = canEdit ? (
    <Button
      ref={editButton}
      variant="ghost"
      size="icon-sm"
      className="text-text-tertiary"
      aria-label={editLabel}
      aria-expanded={editing}
      title={editLabel}
      onClick={() => (editing ? stopEditing() : setEditing(true))}
    >
      <Pencil className="size-3.5" aria-hidden="true" />
    </Button>
  ) : null
  return (
    <>
      <CommentHead {...props} editControl={editControl} />
      {editing ? (
        <div className="mt-1 pl-7">
          <ChangeRequestComposer
            words={{
              label: editLabel,
              placeholder: 'Write a comment',
              submit: 'Save',
              pending: 'Saving…',
            }}
            initialText={comment.body}
            focusOnOpen
            write={(body) =>
              write({ action: 'edit-comment', commentId: comment.id, kind: comment.kind, body })
            }
            onDone={stopEditing}
            onCancel={stopEditing}
          />
        </div>
      ) : (
        <CommentBody {...props} />
      )}
      <CommentFooter {...props} />
    </>
  )
}
