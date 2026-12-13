import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { LockKeyhole, MessageCircleQuestion } from 'lucide-react'
import type { Ref, RefObject } from 'react'
import { useChatSurfaceSize } from '@/shared/hooks/useChatSurfaceSize'
import { useDockedCardTopInView } from '@/shared/hooks/useDockedCardTopInView'
import { DOCKED_LINE_CONTAINER, DockedCardLine } from '@/shared/ui/DockedCardLine'
import { restoreFocusBeforeRequest } from '../lib/pending-request-focus'
import { useChatDisplayText } from './ChatDisplayPathContext'

/** What the fold toggle of an Authorization request and of a question is called. */
export const REQUEST_FOLD_LABELS = {
  authorization: { showLabel: 'Review', hideLabel: 'Hide request' },
  question: { showLabel: 'Answer', hideLabel: 'Hide question' },
} as const

/**
 * In a small chat a request or question docks above the queue, and where the dock is too short for
 * both folded lines it starts at the request's, as it does again when the dock is resized, until
 * the user scrolls it: it starts at its end, the queue's, and the request's line showed 15px of its
 * 50px at 125% in the smallest pop-out with touch, with a notice. The queue's line, cut at the
 * dock's bottom, is a scroll away.
 */
export function useFoldedRequestInView(
  sectionRef: RefObject<HTMLElement | null>,
  folded: boolean,
  key: string,
) {
  const { narrow, short } = useChatSurfaceSize()
  useDockedCardTopInView(sectionRef, (narrow || short) && folded, key, {
    first: '[data-docked-card="collapsed"]',
  })
}

/** What a request's line says: the kind, the tool that asks and the headline. */
function foldedRequestDescription(requester: string | null, title: string) {
  return requester === null ? `Waiting for you. ${title}` : `Needs decision. ${requester}: ${title}`
}

/**
 * The line's text: the tool that asks, then the headline. The tool gives way first: it shrinks to
 * whatever the headline leaves and then drops, so the headline is the last thing to truncate. Both
 * stay whole in the line's tooltip and name.
 */
function FoldedRequestLabel({
  requester,
  title,
}: {
  readonly requester: string | null
  readonly title: string
}) {
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      {requester === null ? null : (
        <span className="max-w-fit min-w-0 grow basis-0 truncate font-mono text-text-tertiary">
          {requester}
        </span>
      )}
      <span
        className="min-w-0 truncate font-medium text-text-primary"
        data-qa="folded-request-headline"
      >
        {title}
      </span>
    </span>
  )
}

/**
 * A request that holds the Run, folded to one line in a short chat
 * (`docs/specs/session-pop-out.md`, "The chat surface at small sizes"). It says what is asked, the
 * tool and the same headline the whole request shows, and its one action opens the request: no
 * decision is taken from a line that cannot show what it covers. The section names it once.
 */
export function FoldedRequestLine({
  ref,
  interaction,
  requester,
  onExpand,
}: {
  readonly ref?: Ref<HTMLElement>
  readonly interaction: AgentLoopInteraction
  /** The tool that asks for an authorization; none for a question. */
  readonly requester: string | null
  readonly onExpand: () => void
}) {
  const displayRequester = useChatDisplayText(requester ?? '')
  const displayTitle = useChatDisplayText(
    'title' in interaction ? interaction.title : 'Waiting for your answer',
  )
  const authorization = requester !== null
  const description = foldedRequestDescription(
    authorization ? displayRequester : null,
    displayTitle,
  )
  return (
    <section
      ref={ref}
      aria-label={description}
      // While another card is open in a small chat it stays in view next to it, at the dock's top
      // over an opened queue (`globals.css`), opaque over what scrolls under it. Review shows as its
      // chevron where the line is too narrow for it and the headline's words (`DockedFoldToggle`).
      className={`${DOCKED_LINE_CONTAINER} border-b border-border/60 bg-bg px-4 py-1`}
      data-request-ribbon="true"
      data-request-folded=""
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        restoreFocusBeforeRequest()
      }}
    >
      <DockedCardLine
        description={description}
        icon={
          authorization ? (
            <LockKeyhole aria-hidden="true" className="size-3.5 shrink-0 text-accent" />
          ) : (
            <MessageCircleQuestion aria-hidden="true" className="size-3.5 shrink-0 text-accent" />
          )
        }
        label={
          <FoldedRequestLabel
            requester={authorization ? displayRequester : null}
            title={displayTitle}
          />
        }
        named={false}
        toggle={{
          expanded: false,
          ...REQUEST_FOLD_LABELS[authorization ? 'authorization' : 'question'],
          onToggle: onExpand,
        }}
      />
    </section>
  )
}
