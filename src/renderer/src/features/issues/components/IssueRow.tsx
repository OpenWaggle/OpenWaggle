import type { IssueLinkedSession, IssuePageRow } from '@shared/types/issue-page'
import { MessageSquare, User } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import {
  formatIssueUpdatedAt,
  issueNumberText,
  issueStateVisual,
  trackerMark,
  validHexColor,
} from '../lib/issue-presentation'
import { IssueRowSessions } from './IssueRowSessions'

const SHOWN_LABELS = 3
const SHOWN_ASSIGNEES = 2

function IssueRowLabels({ row }: { readonly row: IssuePageRow }) {
  if (row.labels.length === 0) return null
  const hidden = row.labels.length - SHOWN_LABELS
  return (
    <span
      className="flex min-w-0 flex-wrap items-center gap-1"
      title={row.labels.map((label) => label.name).join(', ')}
    >
      {row.labels.slice(0, SHOWN_LABELS).map((label) => {
        const swatch = validHexColor(label.color)
        return (
          <span
            key={label.name}
            className="inline-flex max-w-28 items-center gap-1 truncate rounded-full border border-border-light bg-bg-secondary px-1.5 py-0.25 text-xs text-text-secondary"
          >
            {swatch === null ? null : (
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full border border-border"
                style={{ backgroundColor: swatch }}
              />
            )}
            <span className="min-w-0 truncate">{label.name}</span>
          </span>
        )
      })}
      {hidden > 0 ? <span className="text-xs text-text-tertiary">+{hidden}</span> : null}
    </span>
  )
}

function IssueRowPlace({ row }: { readonly row: IssuePageRow }) {
  const mark = trackerMark(row.tracker)
  const number = issueNumberText(row.number)
  const updated = formatIssueUpdatedAt(row.updatedAt)
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs text-text-tertiary">
      {mark === null ? null : (
        <span
          title={`${mark.name}, ${row.host}`}
          className="shrink-0 rounded-sm border border-border-light px-1 leading-3.5 font-medium text-text-secondary"
        >
          <span aria-hidden="true">{mark.mark}</span>
          <span className="sr-only">{mark.name}</span>
        </span>
      )}
      <span className="flex min-w-0 flex-1 gap-1" title={`${row.repository}${number}`}>
        <span className="min-w-0 truncate">{row.repository}</span>
        <span className="shrink-0 tabular-nums">{number}</span>
      </span>
      {row.commentCount > 0 ? (
        <span
          className="inline-flex shrink-0 items-center gap-0.5 tabular-nums"
          title={`${String(row.commentCount)} ${row.commentCount === 1 ? 'comment' : 'comments'}`}
        >
          <MessageSquare aria-hidden="true" className="size-3" />
          <span>{row.commentCount}</span>
        </span>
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

function IssueRowFacts({ row }: { readonly row: IssuePageRow }) {
  const assignees = row.assignees.slice(0, SHOWN_ASSIGNEES)
  const extraAssignees = row.assignees.length - assignees.length
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-tertiary">
      {row.author === null ? null : (
        <span
          className="min-w-0 max-w-28 shrink truncate text-text-secondary"
          title={`Author: ${row.author.login}`}
        >
          {row.author.login}
        </span>
      )}
      {assignees.length > 0 ? (
        <span
          className="inline-flex min-w-0 items-center gap-1 text-text-tertiary"
          title={`Assigned to ${row.assignees.map((person) => person.login).join(', ')}`}
        >
          <User aria-hidden="true" className="size-3 shrink-0" />
          <span className="max-w-32 truncate">
            {assignees.map((person) => person.login).join(', ')}
            {extraAssignees > 0 ? ` +${String(extraAssignees)}` : ''}
          </span>
        </span>
      ) : null}
      <IssueRowLabels row={row} />
    </span>
  )
}

export function IssueRow({
  row,
  selected,
  tabbable,
  linked,
  onOpen,
  onFocus,
}: {
  readonly row: IssuePageRow
  readonly selected: boolean
  readonly tabbable: boolean
  readonly linked: readonly IssueLinkedSession[]
  readonly onOpen: (url: string) => void
  readonly onFocus: (url: string) => void
}) {
  const state = issueStateVisual(row.state, row.stateReason)
  return (
    <div
      className={cn(
        'relative rounded-md transition-colors',
        selected ? 'bg-bg-active' : 'hover:bg-bg-hover',
      )}
    >
      <Button
        variant="unstyled"
        data-issue-row=""
        data-url={row.url}
        aria-current={selected ? 'true' : undefined}
        tabIndex={tabbable ? 0 : -1}
        onClick={() => onOpen(row.url)}
        onFocus={() => onFocus(row.url)}
        className="flex w-full min-w-0 gap-2.5 px-2.5 py-2 text-left after:absolute after:inset-0 after:rounded-md"
      >
        <state.Icon
          aria-hidden="true"
          className={cn('mt-0.75 size-3.5 shrink-0', state.iconTone)}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 text-sm/5 break-words text-text-primary" title={row.title}>
            <span className="sr-only">{state.label} issue: </span>
            {row.title}
          </span>
          <IssueRowPlace row={row} />
          <IssueRowFacts row={row} />
        </span>
      </Button>
      {linked.length === 0 ? null : (
        <div className="-mt-1.5 flex min-w-0 pr-2.5 pb-1.5 pl-7.5">
          <IssueRowSessions linked={linked} tabbable={tabbable} />
        </div>
      )}
    </div>
  )
}
