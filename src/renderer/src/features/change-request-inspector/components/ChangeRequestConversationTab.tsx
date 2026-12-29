import { useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { useChangeRequestConversation } from '@/queries/change-request-reads'
import { changeRequestQueryKeys } from '@/queries/linked-change-request-keys'
import { useNow } from '@/shared/hooks/useNow'
import {
  conversationItems,
  unresolvedThreadCount,
} from '../model/change-request-conversation-items'
import { ChangeRequestReadFailure } from './ChangeRequestReadFailure'
import { ConversationComment, ConversationThread } from './ChangeRequestConversationEntries'
import {
  type ConversationDescription,
  ConversationDescriptionEntry,
  TimelineEventEntry,
} from './ChangeRequestConversationExtras'
import { ChangeRequestComposer } from './ChangeRequestComposer'
import { useUnresolvedThreadLanding } from './inspector-focus-landing'
import {
  type InspectorContext,
  providerName,
  requestNoun,
  TabReading,
  TruncatedNote,
} from './inspector-links'
import {
  type ChangeRequestAbilities,
  useChangeRequestAbilities,
} from './use-change-request-abilities'

/** "Leave a comment" at the end of the conversation, where the host and the person may comment. */
function NewComment({
  url,
  context,
  abilities,
}: {
  readonly url: string
  readonly context: InspectorContext
  readonly abilities: ChangeRequestAbilities
}) {
  const { write } = useChangeRequestWrite(url)
  if (!abilities.comment) return null
  return (
    <div className="mt-3 max-w-3xl px-4">
      <ChangeRequestComposer
        words={{
          label: `Comment on this ${requestNoun(context.provider)}`,
          placeholder: 'Leave a comment',
          submit: 'Comment',
          pending: 'Commenting…',
        }}
        write={(body) => write({ action: 'comment', body })}
      />
    </div>
  )
}

/** A review's own text counts as a comment. */
function counted(count: number, noun: string) {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}

/**
 * Comments, reviews and review threads in the order they were written. Takes its width from its
 * container, so the same body serves the narrow inspector and a wide page. With `description`
 * (the Pull requests page), the request's description comes first and the timeline's events sit
 * between the comments. A host that cannot read the conversation (`activity` false) is not asked:
 * the description stands alone.
 */
export function ChangeRequestConversationTab({
  url,
  context,
  description,
  activity = true,
}: {
  readonly url: string
  readonly context: InspectorContext
  readonly description?: ConversationDescription
  readonly activity?: boolean
}) {
  const { outcome, refreshing, readAt } = useChangeRequestConversation(activity ? url : null)
  const abilities = useChangeRequestAbilities(url)
  const queryClient = useQueryClient()
  const now = useNow()
  const container = useRef<HTMLDivElement>(null)
  // Asked to open at the first unresolved thread (the sidebar card's comment count).
  useUnresolvedThreadLanding({ read: outcome !== null, container })
  const retry = () =>
    void queryClient.invalidateQueries({
      queryKey: changeRequestQueryKeys.changeRequestConversation(url),
    })
  const site = providerName(context.provider, url)
  if (!activity) {
    return description === undefined ? null : (
      <div className="max-w-3xl px-4 py-3">
        <ConversationDescriptionEntry
          description={description}
          subject={{ url, page: url, site }}
          imagesReadable={abilities.images}
        />
      </div>
    )
  }
  if (outcome === null) return <TabReading>Reading the conversation…</TabReading>
  if (!outcome.ok) {
    return (
      <ChangeRequestReadFailure
        failure={outcome}
        subject="conversation"
        url={url}
        context={context}
        readAt={readAt}
        now={now}
        onRetry={retry}
      />
    )
  }
  const items = conversationItems(outcome.value, { timeline: description !== undefined })
  const threads = outcome.value.reviewThreads.length
  const comments = items.filter((item) => item.kind === 'comment').length
  const unresolved = unresolvedThreadCount(outcome.value)
  const entry = { url, context, abilities, site, now }
  const tally = `${counted(comments, 'comment')} · ${counted(threads, 'thread')}${threads > 0 ? `, ${String(unresolved)} unresolved` : ''}`
  return (
    <div ref={container} className="pb-4">
      <p className="flex min-h-8 items-center px-4 text-xs text-text-tertiary">
        <span className="truncate" title={tally}>
          {tally}
        </span>
        <output aria-live="polite" className="ml-auto shrink-0">
          {refreshing ? 'Updating…' : ''}
        </output>
      </p>
      {outcome.value.truncated ? (
        <TruncatedNote context={context} url={url} what="comments" />
      ) : null}
      {description === undefined ? null : (
        <div className="mb-2 max-w-3xl px-4">
          <ConversationDescriptionEntry
            description={description}
            subject={{ url, page: url, site }}
            imagesReadable={abilities.images}
          />
        </div>
      )}
      {items.length === 0 ? (
        <p className="px-4 py-2 text-sm text-text-tertiary">No comments or reviews yet.</p>
      ) : (
        <ol className="flex max-w-3xl flex-col gap-2 px-4">
          {items.map((item) => (
            <li key={item.id} className="min-w-0">
              {item.kind === 'comment' ? (
                <ConversationComment comment={item.comment} {...entry} />
              ) : null}
              {item.kind === 'thread' ? (
                <ConversationThread thread={item.thread} {...entry} />
              ) : null}
              {item.kind === 'event' ? (
                <TimelineEventEntry event={item.event} context={context} now={now} />
              ) : null}
            </li>
          ))}
        </ol>
      )}
      <NewComment url={url} context={context} abilities={abilities} />
    </div>
  )
}
