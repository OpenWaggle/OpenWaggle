import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { cn } from '@/shared/lib/cn'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import type { PullRequestRowData } from '../lib/pull-request-list-model'
import {
  providerMark,
  requestNoun,
  rowChecks,
  rowReview,
  rowState,
  rowUpdatedAt,
} from '../lib/pull-request-row-presentation'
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

/** Where the request lives, by its host's mark (GitLab) and repository, and its age. */
function RowPlace({ row }: { readonly row: PullRequestRowData }) {
  const repository = `${row.repository.owner}/${row.repository.repository}`
  const number = changeRequestNumberText(row.repository.provider, row.number)
  const mark = providerMark(row.repository.provider)
  const updated = rowUpdatedAt(row.updatedAt)
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs text-text-tertiary">
      {mark === null ? null : (
        <span
          title={`${mark.name}, ${row.repository.host}`}
          className="shrink-0 rounded-sm border border-border-light px-1 font-medium text-text-secondary"
        >
          <span aria-hidden="true">{mark.mark}</span>
          <span className="sr-only">{mark.name}</span>
        </span>
      )}
      <span className="min-w-0 flex-1 truncate" title={`${repository}${number}`}>
        {repository} <span className="tabular-nums">{number}</span>
      </span>
      {updated === null ? null : (
        <time dateTime={updated.iso} title={updated.title} className="shrink-0 tabular-nums">
          <span className="sr-only">updated </span>
          {formatCompactRelativeTime(updated.time)}
        </time>
      )}
    </span>
  )
}

/** Who wrote it, its checks and review, whether its repository is a project here, its labels. */
function RowFacts({ row }: { readonly row: PullRequestRowData }) {
  return (
    <span className="flex min-w-0 items-center gap-2 overflow-hidden text-xs text-text-tertiary">
      {row.author === null ? null : (
        <span className="min-w-0 max-w-32 shrink truncate text-text-secondary" title={row.author}>
          {row.author}
        </span>
      )}
      <RowSignals row={row} />
      {row.projectPath === null ? (
        <span className="shrink-0 whitespace-nowrap">not a project</span>
      ) : null}
      <RowLabels row={row} />
    </span>
  )
}

/**
 * One request in the list (story 37): its state glyph and title, then the repository and number,
 * author, checks, review, labels when the list has room, and when it last changed. A request whose
 * repository is no project here says so (story 45). The Sessions that link it sit on a last line
 * of their own controls; the row's button covers the rest of the row.
 */
export function PullRequestRow({
  row,
  selected,
  tabbable,
  linked,
  onOpen,
  onFocus,
}: {
  readonly row: PullRequestRowData
  readonly selected: boolean
  /** The one row Tab reaches; the arrow keys move between rows. */
  readonly tabbable: boolean
  readonly linked: readonly ChangeRequestLinkedSession[]
  readonly onOpen: (url: string) => void
  readonly onFocus: (url: string) => void
}) {
  const state = rowState(row.state)
  return (
    <div
      className={cn(
        'relative rounded-md transition-colors',
        selected ? 'bg-bg-active' : 'hover:bg-bg-hover',
      )}
    >
      <Button
        variant="unstyled"
        data-pr-row=""
        data-url={row.url}
        aria-current={selected ? 'true' : undefined}
        tabIndex={tabbable ? 0 : -1}
        onClick={() => onOpen(row.url)}
        onFocus={() => onFocus(row.url)}
        className="flex w-full min-w-0 gap-2.5 px-2.5 py-2 text-left after:absolute after:inset-0 after:rounded-md"
      >
        <state.Icon aria-hidden="true" className={cn('mt-0.5 size-3.5 shrink-0', state.tone)} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm text-text-primary" title={row.title}>
            <span className="sr-only">
              {state.word} {requestNoun(row.repository.provider)}:{' '}
            </span>
            {row.title}
          </span>
          <RowPlace row={row} />
          <RowFacts row={row} />
        </span>
      </Button>
      {linked.length === 0 ? null : (
        <div className="-mt-1.5 flex min-w-0 pr-2.5 pb-1.5 pl-7.5">
          <PullRequestRowSessions linked={linked} tabbable={tabbable} />
        </div>
      )}
    </div>
  )
}
