import type {
  ChangeRequestTimelineEvent,
  ChangeRequestTimelineKind,
} from '@shared/types/change-request-conversation'
import {
  CircleDot,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Pencil,
  Tag,
  UserPlus,
} from 'lucide-react'
import { use } from 'react'
import { inspectorTime, relativeInspectorTime } from '../model/change-request-time'
import type { InspectorContext } from './inspector-links'
import { subjectImages } from './ChangeRequestMarkdownImage'
import { InspectorMarkdownContext, type MarkdownSubject } from './inspector-markdown'

/*
 * The Pull requests page's parts of a conversation: the request's description, first, and the
 * timeline's events between the comments. The inspector shows neither.
 */

/** What the Conversation tab shows above the comments on the Pull requests page. */
export interface ConversationDescription {
  readonly author: string | null
  readonly body: string | null
}

const EVENT_ICON: Readonly<Record<ChangeRequestTimelineKind, typeof CircleDot>> = {
  committed: GitCommitHorizontal,
  'force-pushed': GitCommitHorizontal,
  'review-requested': UserPlus,
  labeled: Tag,
  unlabeled: Tag,
  renamed: Pencil,
  'base-changed': GitBranch,
  ready: CircleDot,
  draft: GitPullRequestDraft,
  closed: GitPullRequestClosed,
  reopened: CircleDot,
  merged: GitMerge,
  other: CircleDot,
}

/** The driver writes "Added the label x"; after the actor's name it reads "added the label x". */
function afterName(text: string) {
  return text.length > 0 ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text
}

export function ConversationDescriptionEntry({
  description,
  subject,
  imagesReadable,
}: {
  readonly description: ConversationDescription
  readonly subject: MarkdownSubject
  readonly imagesReadable: boolean
}) {
  const markdown = use(InspectorMarkdownContext)
  const body = description.body?.trim() ?? ''
  const author = description.author ?? 'The author'
  return (
    <article className="rounded-lg border border-border px-3 py-2">
      <div className="flex min-h-6 min-w-0 items-center gap-2 text-xs text-text-tertiary">
        <span
          aria-hidden="true"
          className="flex size-5 shrink-0 items-center justify-center rounded-full bg-bg-hover text-xs text-text-secondary uppercase"
        >
          {author.slice(0, 1)}
        </span>
        <span className="min-w-0 truncate" title={author}>
          <span className="font-semibold text-text-primary">{author}</span> wrote the description
        </span>
      </div>
      <div className="mt-1 pl-7">
        {body.length > 0 ? (
          markdown(body, subjectImages(subject, imagesReadable))
        ) : (
          <p className="text-sm text-text-tertiary">No description.</p>
        )}
      </div>
    </article>
  )
}

export function TimelineEventEntry({
  event,
  context,
  now,
}: {
  readonly event: ChangeRequestTimelineEvent
  readonly context: InspectorContext
  readonly now: number
}) {
  const Icon = EVENT_ICON[event.kind]
  const time = (context.relativeTimes === true ? relativeInspectorTime : inspectorTime)(
    Date.parse(event.createdAt),
    now,
  )
  const actor = event.actor?.login ?? null
  const text = event.text ?? 'Changed the request'
  const line = actor === null ? text : `${actor} ${afterName(text)}`
  return (
    <div className="flex min-h-7 min-w-0 items-center gap-2 px-3 text-xs text-text-tertiary">
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate" title={line}>
        {actor === null ? null : <span className="text-text-secondary">{actor}</span>}
        {actor === null ? text : ` ${afterName(text)}`}
      </span>
      <time className="shrink-0 tabular-nums" dateTime={time.iso} title={time.title}>
        {time.label}
      </time>
    </div>
  )
}
