import type { IssueStateReason } from '@shared/types/issue-tracker'
import type { LinkedChangeRequestProviderId } from '@shared/types/linked-change-request'
import { CheckCircle2, CircleDot } from 'lucide-react'
import type { ComponentType } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { ChangeRequestMentionsStatus } from '../hooks/useChangeRequestMentions'
import type { MentionCandidate } from '../lib/change-request-mention-items'
import type { MentionAnchor, MentionPanelProps } from '../model/chunk-peers'
import {
  ChangeRequestStateGlyph,
  changeRequestNumber,
  changeRequestPlural,
  changeRequestStateLabel,
} from './ChangeRequestStateGlyph'

/** What the list shows: its rows, how the read stands, and the query they match. */
interface MentionListView {
  readonly items: readonly MentionCandidate[]
  readonly status: ChangeRequestMentionsStatus
  readonly provider: LinkedChangeRequestProviderId | null
  readonly query: string
}

interface ChangeRequestMentionListProps {
  readonly list: MentionListView
  readonly highlightIndex: number
  readonly position: MentionAnchor
  /** The composer's mention panel, lent with the list (`model/chunk-peers.ts`). */
  readonly Panel: ComponentType<MentionPanelProps>
  readonly onSelect: (item: MentionCandidate) => void
  readonly onClose: () => void
}

function IssueGlyph({
  state,
  stateReason,
}: {
  readonly state: 'open' | 'closed' | null
  readonly stateReason: IssueStateReason
}) {
  if (state === 'closed') {
    const tone = stateReason === 'not-planned' ? 'text-neutral' : 'text-review'
    return <CheckCircle2 aria-label="Closed issue" className={cn('size-3.5 shrink-0', tone)} />
  }
  return (
    <CircleDot
      aria-label={state === 'open' ? 'Open issue' : 'Issue'}
      className={cn('size-3.5 shrink-0', state === 'open' ? 'text-success' : 'text-text-tertiary')}
    />
  )
}

function describeMentionRow(item: MentionCandidate) {
  const isIssue = item.kind === 'issue'
  const state = isIssue
    ? item.state === 'closed'
      ? 'Closed'
      : item.state === 'open'
        ? 'Open'
        : null
    : changeRequestStateLabel(item.state)
  const numberLabel =
    item.number === null
      ? null
      : isIssue
        ? `#${String(item.number)}`
        : changeRequestNumber(item.provider, item.number)
  const trailing = item.linked ? 'Linked' : isIssue ? 'Issue' : item.author
  const titleText = [item.title, state, item.author].filter(Boolean).join(' · ')
  return { isIssue, state, numberLabel, trailing, titleText }
}

function MentionRow({
  item,
  highlighted,
  onSelect,
}: {
  readonly item: MentionCandidate
  readonly highlighted: boolean
  readonly onSelect: (item: MentionCandidate) => void
}) {
  const row = describeMentionRow(item)
  return (
    <Button
      variant="unstyled"
      type="button"
      data-highlighted={highlighted}
      data-mention-kind={item.kind}
      title={row.titleText}
      className={cn(
        'flex min-h-8 w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left text-sm',
        highlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover',
      )}
      onMouseDown={(event) => {
        event.preventDefault()
        onSelect(item)
      }}
    >
      {item.kind === 'issue' ? (
        <IssueGlyph state={item.state} stateReason={item.stateReason} />
      ) : (
        <ChangeRequestStateGlyph state={item.state} {...(row.state ? { label: row.state } : {})} />
      )}
      {row.numberLabel === null ? null : (
        <span className="shrink-0 tabular-nums text-text-tertiary">{row.numberLabel}</span>
      )}
      <span className="min-w-0 flex-1 truncate text-text-primary">{item.title}</span>
      {row.trailing === null ? null : (
        <span className="max-w-24 shrink-0 truncate text-xs text-text-tertiary">
          {row.trailing}
        </span>
      )}
    </Button>
  )
}

/** A line under the rows, or in their place, that says how the list stands. */
function StatusRow({
  status,
  plural,
  empty,
  query,
}: {
  readonly status: ChangeRequestMentionsStatus
  readonly plural: string
  readonly empty: boolean
  readonly query: string
}) {
  if (status.kind === 'loading') {
    return (
      <p role="status" className="min-h-8 px-3 py-1.5 text-sm text-text-tertiary">
        {`Finding open ${plural}…`}
      </p>
    )
  }
  if (status.kind === 'ready') {
    if (!empty) return null
    return (
      <p className="min-h-8 px-3 py-1.5 text-sm text-text-tertiary">
        {query.length > 0 ? `Nothing matches #${query}.` : `No open ${plural} in this project.`}
      </p>
    )
  }
  return (
    <div className="px-3 py-1.5">
      <p className="text-sm text-text-secondary">
        {status.kind === 'not-connected' ? `Sign in to list ${plural}` : `Could not list ${plural}`}
      </p>
      <p className="mt-0.5 text-xs break-words text-text-tertiary">
        {status.kind === 'not-connected'
          ? `${status.message} You can save a token in Settings > Connections > Source control.`
          : status.message}
      </p>
    </div>
  )
}

/** The `#` list: the Session's linked requests, then the project's open ones. */
export function ChangeRequestMentionList({
  list: { items, status, provider, query },
  highlightIndex,
  position,
  Panel,
  onSelect,
  onClose,
}: ChangeRequestMentionListProps) {
  const plural = changeRequestPlural(provider)
  return (
    <Panel position={position} highlightIndex={highlightIndex} onClose={onClose}>
      {items.map((item, index) => (
        <MentionRow
          key={item.key}
          item={item}
          highlighted={index === highlightIndex}
          onSelect={onSelect}
        />
      ))}
      <StatusRow status={status} plural={plural} empty={items.length === 0} query={query} />
    </Panel>
  )
}
