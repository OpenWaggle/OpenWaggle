import { FolderX } from 'lucide-react'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { cn } from '@/shared/lib/cn'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import { usePullRequestRowPrefetch } from '../hooks/usePullRequestRowPrefetch'
import type { PullRequestRowData } from '../lib/pull-request-synced-rows'
import {
  providerMark,
  requestNoun,
  rowChecks,
  rowReview,
  rowState,
  rowUpdatedAt,
} from '../lib/pull-request-row-presentation'
import { OTHER_COPY_ANCHOR_SCOPE, OtherCopyControl, OtherCopyPlace } from './PullRequestOtherCopy'
import { PullRequestRowSessions } from './PullRequestRowSessions'

/** Labels a row shows when the list has room; the rest are counted. */
const SHOWN_LABELS = 2

/** How the list's arrow keys find its rows. */
export const PULL_REQUEST_ROW_SELECTOR = '[data-pr-row]'

function RowLabels({ row }: { readonly row: PullRequestRowData }) {
  const labels = row.labels ?? []
  if (labels.length === 0) return null
  const hidden = labels.length - SHOWN_LABELS
  return (
    <span
      className="hidden min-w-0 items-center gap-1 @md/pr-list:flex"
      title={labels.map((label) => label.name).join(', ')}
    >
      {labels.slice(0, SHOWN_LABELS).map((label) => (
        <span
          key={label.name}
          className="max-w-28 truncate rounded-full border border-border-light px-1.5 text-text-secondary"
        >
          {label.name}
        </span>
      ))}
      {hidden > 0 ? <span>+{hidden}</span> : null}
    </span>
  )
}

function RowSignals({ row }: { readonly row: PullRequestRowData }) {
  const checks = rowChecks(row.checksState)
  const review = rowReview(row.reviewDecision)
  return (
    <>
      {checks === null ? null : (
        <span className={cn('flex shrink-0 items-center', checks.tone)} title={checks.word}>
          <checks.Icon aria-hidden="true" className="size-3" />
          <span className="sr-only">{checks.word}</span>
        </span>
      )}
      {review === null ? null : (
        <span className={cn('shrink-0 whitespace-nowrap', review.tone)}>{review.word}</span>
      )}
    </>
  )
}

/** What the glyph after a row's repository says, as its tooltip and to a screen reader. */
export const NOT_A_PROJECT_HINT =
  'This repository is not one of your projects yet. You can read and review the request, or choose Work on this to clone it and start a Session.'

/**
 * A row whose repository is no project here (story 45): a muted glyph, since in a profile with few
 * projects most rows carry it. A row whose repository is a project shows nothing extra.
 */
function NotAProjectMark() {
  return (
    <span title={NOT_A_PROJECT_HINT} className="flex shrink-0 items-center text-text-muted">
      <FolderX aria-hidden="true" className="size-3" />
      <span className="sr-only">, not a project</span>
    </span>
  )
}

/**
 * Where the request lives, by its host's mark (GitLab) and repository, whether that repository is
 * a project here, and its age.
 */
function RowPlace({ row }: { readonly row: PullRequestRowData }) {
  const repository = `${row.repository.owner}/${row.repository.repository}`
  const number = changeRequestNumberText(row.repository.provider, row.number)
  const mark = providerMark(row.repository.provider)
  const updated = rowUpdatedAt(row.updatedAt)
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs text-text-tertiary">
      {mark === null ? null : (
        // Its 14px line and 1px borders fill the line's 16px, so a marked row is as tall as a
        // GitHub row and the two line up in one list.
        <span
          title={`${mark.name}, ${row.repository.host}`}
          className="shrink-0 rounded-sm border border-border-light px-1 leading-3.5 font-medium text-text-secondary"
        >
          <span aria-hidden="true">{mark.mark}</span>
          <span className="sr-only">{mark.name}</span>
        </span>
      )}
      {/* The repository gives way first; the number, what tells two rows apart, never truncates. */}
      <span className="flex min-w-0 flex-1 gap-1" title={`${repository}${number}`}>
        <span className="min-w-0 truncate">{repository}</span>{' '}
        <span className="shrink-0 tabular-nums">{number}</span>
        <OtherCopyPlace other={row.otherCopy} />
      </span>
      {row.projectPath === null ? <NotAProjectMark /> : null}
      {updated === null ? null : (
        <time dateTime={updated.iso} title={updated.title} className="shrink-0 tabular-nums">
          <span className="sr-only">updated </span>
          {formatCompactRelativeTime(updated.time)}
        </time>
      )}
    </span>
  )
}

/** Who wrote it, its checks and review, and its labels when the list has room. */
function RowFacts({ row }: { readonly row: PullRequestRowData }) {
  return (
    <span className="flex min-w-0 items-center gap-2 overflow-hidden text-xs text-text-tertiary">
      {row.author === null ? null : (
        <span className="min-w-0 max-w-32 shrink truncate text-text-secondary" title={row.author}>
          {row.author}
        </span>
      )}
      <RowSignals row={row} />
      <RowLabels row={row} />
    </span>
  )
}

/**
 * One request in the list (story 37): its state glyph and title, then the repository and number,
 * author, checks, review, labels when the list has room, and when it last changed. The title takes
 * up to two lines. A request whose repository is no project here says so with a glyph (story 45).
 * A request synced between GitHub and TanStack Source shows the copy it opens, and a control
 * after its number opens the other (ADR 0109). The Sessions that link it sit on a last line of
 * their own controls; the row's button covers the rest of the row.
 */
export function PullRequestRow({
  row,
  selected,
  otherOpen,
  tabbable,
  linked,
  onOpen,
  onFocus,
}: {
  readonly row: PullRequestRowData
  readonly selected: boolean
  /** The detail shows the row's other copy, which its control opens. */
  readonly otherOpen: boolean
  /** The one row Tab reaches; the arrow keys move between rows. */
  readonly tabbable: boolean
  readonly linked: readonly ChangeRequestLinkedSession[]
  readonly onOpen: (url: string) => void
  readonly onFocus: (url: string) => void
}) {
  const state = rowState(row.state)
  const prefetch = usePullRequestRowPrefetch(row.url, selected)
  return (
    <div
      className={cn(
        'relative rounded-md transition-colors',
        OTHER_COPY_ANCHOR_SCOPE,
        selected ? 'bg-bg-active' : 'hover:bg-bg-hover',
      )}
      onPointerEnter={prefetch.onPointerEnter}
      onPointerLeave={prefetch.onPointerLeave}
      onFocus={prefetch.onFocus}
      onBlur={prefetch.onBlur}
    >
      <Button
        variant="unstyled"
        data-pr-row=""
        data-url={row.url}
        data-other-url={row.otherCopy?.url}
        // While the other copy is open, its control is the current one, not this button.
        aria-current={selected && !otherOpen ? 'true' : undefined}
        tabIndex={tabbable ? 0 : -1}
        onClick={() => onOpen(row.url)}
        onFocus={() => onFocus(row.url)}
        className="flex w-full min-w-0 gap-2.5 px-2.5 py-2 text-left after:absolute after:inset-0 after:rounded-md"
      >
        {/* On the title's first line, however many lines the title takes. */}
        <state.Icon aria-hidden="true" className={cn('mt-0.75 size-3.5 shrink-0', state.tone)} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          {/* Two lines: a Conventional Commit subject is told apart by its second half. */}
          <span className="line-clamp-2 text-sm/5 break-words text-text-primary" title={row.title}>
            <span className="sr-only">
              {state.word} {requestNoun(row.repository.provider)}:{' '}
            </span>
            {row.title}
          </span>
          <RowPlace row={row} />
          <RowFacts row={row} />
        </span>
      </Button>
      <OtherCopyControl
        other={row.otherCopy}
        open={otherOpen}
        tabbable={tabbable}
        onOpen={onOpen}
        onFocus={() => onFocus(row.url)}
      />
      {linked.length === 0 ? null : (
        <div className="-mt-1.5 flex min-w-0 pr-2.5 pb-1.5 pl-7.5">
          <PullRequestRowSessions linked={linked} tabbable={tabbable} />
        </div>
      )}
    </div>
  )
}
