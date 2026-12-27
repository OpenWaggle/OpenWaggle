import type { SessionFollowUpQueueItem } from '@/features/chat/hooks'
import { AlertTriangle, Pause, Play, Timer } from 'lucide-react'
import { type RefObject, useRef } from 'react'
import { Button } from '@/shared/ui/Button'
import { DockedCardLine, DockedLineLabel } from '@/shared/ui/DockedCardLine'
import {
  HEAD_NEEDS_YOU_COPY,
  HEAD_NEEDS_YOU_SHORT,
  type NeedsYouFit,
  RESUME_ICON_ONLY_ATTRIBUTE,
  RESUME_WORD,
  useNeedsYouFit,
} from '../hooks/useNeedsYouFit'

const QUEUE_STATE_BUTTON_CLASS =
  'ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-accent hover:bg-accent-fill/8 aria-disabled:text-text-muted aria-disabled:opacity-50'

function resumeTitle(headNeedsAttention: boolean) {
  return headNeedsAttention
    ? 'Resolve the first Follow-up before resuming the queue.'
    : 'Resume Follow-up delivery'
}

export interface QueueStateProps {
  readonly headNeedsAttention: boolean
  readonly isChangingState: boolean
  readonly queueState: 'running' | 'paused'
  readonly onResume: () => void
  readonly onPause: () => void
}

/** Resume on the paused line: its element for measuring, and whether it shows its icon alone. */
interface ResumePlace {
  readonly ref: RefObject<HTMLButtonElement | null>
  readonly iconOnly: boolean
}

/**
 * Pause or Resume the queue's delivery. On the paused line Resume shows as its icon, named and
 * titled "Resume", where even "Needs you" would not fit beside its word.
 */
function QueueStateButton({
  headNeedsAttention,
  isChangingState,
  queueState,
  onResume,
  onPause,
  resume,
}: QueueStateProps & { readonly resume?: ResumePlace }) {
  const iconOnly = resume?.iconOnly === true
  return queueState === 'paused' ? (
    <Button
      variant="unstyled"
      type="button"
      onClick={() => {
        if (!isChangingState && !headNeedsAttention) onResume()
      }}
      aria-disabled={isChangingState || headNeedsAttention}
      {...(iconOnly
        ? { 'aria-label': RESUME_WORD, title: RESUME_WORD, [RESUME_ICON_ONLY_ATTRIBUTE]: '' }
        : { title: resumeTitle(headNeedsAttention) })}
      className={QUEUE_STATE_BUTTON_CLASS}
      {...(resume ? { ref: resume.ref } : {})}
    >
      <Play aria-hidden="true" className="size-3" />
      {iconOnly ? null : <span className="text-xs font-semibold">{RESUME_WORD}</span>}
    </Button>
  ) : (
    <Button
      variant="unstyled"
      type="button"
      onClick={() => {
        if (!isChangingState) onPause()
      }}
      aria-disabled={isChangingState}
      title="Pause Follow-up delivery"
      aria-description="The current Run finishes and nothing more starts until you resume."
      className={QUEUE_STATE_BUTTON_CLASS}
    >
      <Pause aria-hidden="true" className="size-3" />
      <span className="text-xs font-semibold">Pause</span>
    </Button>
  )
}

/**
 * The opened queue's heading. Where it is narrow the word shortens first, then goes: the count and
 * Pause stay whole ("Queued" and its count were cut to "Quet").
 */
export function QueueHeaderRow({ count, ...state }: QueueStateProps & { readonly count: number }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Timer className="size-3 shrink-0 text-text-tertiary" />
      <span className="min-w-0 truncate text-xs font-semibold text-text-tertiary">
        {state.queueState === 'paused' ? 'Queue paused' : 'Queued'}
      </span>
      <span
        className="flex size-4.5 shrink-0 items-center justify-center rounded-full bg-text-tertiary/12 text-xs font-semibold text-text-tertiary"
        data-qa="queue-count"
      >
        {count}
      </span>
      <QueueStateButton {...state} />
    </div>
  )
}

/** What the queue's fold toggle is called. */
export const QUEUE_FOLD_LABELS = {
  showLabel: 'Show queued messages',
  hideLabel: 'Hide queued messages',
} as const

/**
 * Why Resume does nothing, leading the line and the last to shorten. After it the status, which
 * goes to the clipped second row where both do not fit: as its own item after the status the
 * warning went there, and at 125% in a 420px pop-out only its icon showed. Where the sentence does
 * not fit the line it says "Needs you": cut, it read "The first messa…", or "T…" on a phone page at
 * 125%. The line's tooltip and name keep the sentence. `labelRef` takes the line's label, whose
 * width is what is left beside the icon and buttons.
 */
function NeedsYouName({
  status,
  fit,
  labelRef,
}: {
  readonly status: string
  readonly fit: NeedsYouFit
  readonly labelRef: RefObject<HTMLElement | null>
}) {
  return (
    <span
      className="flex h-4 min-w-0 flex-wrap items-baseline gap-x-1.5 overflow-hidden"
      ref={(name) => {
        labelRef.current = name?.parentElement ?? null
      }}
    >
      <span className="min-w-0 truncate text-warning" data-qa="queue-needs-you">
        {fit === 'sentence' ? HEAD_NEEDS_YOU_COPY : HEAD_NEEDS_YOU_SHORT}
      </span>
      <span className="shrink-0 font-semibold text-text-tertiary">{status}</span>
    </span>
  )
}

/**
 * How many wait, as the queue's line says it: the count stays whole (as one unit it was cut by the
 * line, to "Queu", on a 320 × 568 phone page at 125% with touch), and the word shortens with an
 * ellipsis to 2.25rem, then wraps away to the clipped second row: at 125% on that page it read
 * "Q..", which says nothing the line's timer icon does not. So the count comes first and the row
 * runs right to left. Where the first message follows, the name keeps the line and the message
 * wraps away first.
 */
function QueueCountName({ status, count }: { readonly status: string; readonly count: number }) {
  return (
    <span className="flex h-4 min-w-0 flex-row-reverse flex-wrap items-baseline justify-end gap-x-1 overflow-hidden font-semibold text-text-tertiary">
      <span className="shrink-0" data-qa="queue-count">
        {count}
      </span>
      <span className="max-w-fit min-w-9 grow basis-0 truncate">{status}</span>
    </span>
  )
}

/**
 * The queue as one line in a short chat (`docs/specs/session-pop-out.md`, "The chat surface at
 * small sizes"): how many wait and the first of them, Pause or Resume, and the fold toggle. Opened,
 * the same line is the queue's bottom row, its toggle folding the queue again, and the rows show
 * above it with their own actions.
 */
export function QueuedMessagesFoldedLine({
  queue,
  expanded,
  onToggle,
  ...state
}: QueueStateProps & {
  readonly queue: readonly SessionFollowUpQueueItem[]
  readonly expanded: boolean
  readonly onToggle: () => void
}) {
  const first = queue[0]?.text ?? ''
  const status = state.queueState === 'paused' ? 'Queue paused' : 'Queued'
  const needsYou = state.headNeedsAttention && state.queueState === 'paused'
  const labelRef = useRef<HTMLElement | null>(null)
  const resumeRef = useRef<HTMLButtonElement | null>(null)
  const fit = useNeedsYouFit(labelRef, resumeRef, needsYou)
  const description = [
    `${status}: ${String(queue.length)}.`,
    needsYou ? `${HEAD_NEEDS_YOU_COPY}.` : null,
    expanded ? null : first,
  ]
    .filter((part) => part !== null)
    .join(' ')
  return (
    <DockedCardLine
      description={description}
      icon={
        needsYou ? (
          <AlertTriangle aria-hidden="true" className="size-3 shrink-0 text-warning" />
        ) : (
          <Timer aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
        )
      }
      label={
        <DockedLineLabel
          detail={expanded ? null : first}
          name={
            needsYou ? (
              <NeedsYouName
                fit={fit}
                labelRef={labelRef}
                status={`${status} ${String(queue.length)}`}
              />
            ) : (
              <QueueCountName count={queue.length} status={status} />
            )
          }
        />
      }
      primary={
        <QueueStateButton
          {...state}
          resume={{ ref: resumeRef, iconOnly: needsYou && fit === 'resume-icon' }}
        />
      }
      toggle={{ expanded, ...QUEUE_FOLD_LABELS, onToggle }}
      // The opened queue's bottom row stays at the dock's bottom while its rows scroll.
      {...(expanded
        ? { className: 'sticky bottom-0 z-10 -mx-2.5 -mb-1.5 bg-bg-secondary px-2.5 pb-1.5' }
        : {})}
    />
  )
}
