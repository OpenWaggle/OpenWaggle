import { FolderX, MessageSquare } from 'lucide-react'
import type { ReactNode } from 'react'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { cn } from '@/shared/lib/cn'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import { usePullRequestRowPrefetch } from '../hooks/usePullRequestRowPrefetch'
import type { PullRequestRowData } from '../lib/pull-request-synced-rows'
import {
  copyMark,
  requestNoun,
  rowChecks,
  rowChecksCounts,
  rowReview,
  rowState,
  rowUpdatedAt,
} from '../lib/pull-request-row-presentation'
import { OTHER_COPY_ANCHOR_SCOPE, OtherCopyControl, OtherCopyPlace } from './PullRequestOtherCopy'
import { PullRequestRowSessions } from './PullRequestRowSessions'

/** How the list's arrow keys find its rows. */
export const PULL_REQUEST_ROW_SELECTOR = '[data-pr-row]'

/** Where the meta line's counts draw their glyph: 12px, in the text's colour. */
function MetaCount({
  Icon,
  title,
  children,
}: {
  readonly Icon: typeof MessageSquare
  readonly title: string
  readonly children: ReactNode
}) {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums" title={title}>
      <Icon aria-hidden="true" className="size-3" />
      {children}
    </span>
  )
}

/**
 * The state and checks the meta line names, as the design draws them: "Draft" or "Merged" while
 * the request is one, then "N failed", "running" or "passed/total" from the host's counts (the
 * checks glyph alone where the host gives none), then the review decision.
 */
function RowStatus({ row }: { readonly row: PullRequestRowData }) {
  const counts = rowChecksCounts(row.checksCounts)
  const checks = counts ?? rowChecks(row.checksState)
  const review = rowReview(row.reviewDecision)
  return (
    <>
      {row.state === 'draft' ? <span className="shrink-0">Draft</span> : null}
      {row.state === 'merged' ? <span className="shrink-0 text-review">Merged</span> : null}
      {checks === null ? null : (
        <span
          className={cn('inline-flex shrink-0 items-center gap-0.5 tabular-nums', checks.tone)}
          title={counts === null ? checks.word : counts.word}
        >
          <checks.Icon aria-hidden="true" className="size-3" />
          {/* Drawn as "7/7"; heard as "7 of 7 checks passed". */}
          {counts === null ? (
            <span className="sr-only">{checks.word}</span>
          ) : (
            <>
              <span aria-hidden="true">{counts.text}</span>
              <span className="sr-only">{counts.word}</span>
            </>
          )}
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
 * The meta line, as the design draws it on one wrapping line: the host's badge and repository with
 * the number, whether that repository is a project here, the author, the state and checks, the
 * comments, and the age. The Sessions that link the request follow it on a line of their own,
 * since each is a control.
 */
function RowMeta({ row }: { readonly row: PullRequestRowData }) {
  const repository = `${row.repository.owner}/${row.repository.repository}`
  const number = changeRequestNumberText(row.repository.provider, row.number)
  const mark = copyMark(row.repository.provider)
  const updated = rowUpdatedAt(row.updatedAt)
  const comments = row.commentCount ?? 0
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-text-tertiary">
      {/* The repository gives way first; the number, what tells two rows apart, never truncates. */}
      <span className="flex min-w-0 items-center gap-1" title={`${repository}${number}`}>
        {mark === null ? null : (
          <span
            title={`${mark.name}, ${row.repository.host}`}
            className="shrink-0 rounded-sm bg-bg-tertiary px-1 leading-3.5 font-medium text-text-secondary"
          >
            <span aria-hidden="true">{mark.mark}</span>
            <span className="sr-only">{mark.name}</span>
          </span>
        )}
        <span className="min-w-0 truncate">{repository}</span>{' '}
        <span className="shrink-0 tabular-nums">{number}</span>
        <OtherCopyPlace other={row.otherCopy} />
        {row.projectPath === null ? <NotAProjectMark /> : null}
      </span>
      {row.author === null ? null : (
        <span className="max-w-32 min-w-0 shrink truncate" title={row.author}>
          {row.author}
        </span>
      )}
      <RowStatus row={row} />
      {comments > 0 ? (
        <MetaCount
          Icon={MessageSquare}
          title={`${String(comments)} ${comments === 1 ? 'comment' : 'comments'}`}
        >
          {comments}
        </MetaCount>
      ) : null}
      {updated === null ? null : (
        <time dateTime={updated.iso} title={updated.title} className="shrink-0 tabular-nums">
          <span className="sr-only">updated </span>
          {formatCompactRelativeTime(updated.time)}
        </time>
      )}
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
          <RowMeta row={row} />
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
