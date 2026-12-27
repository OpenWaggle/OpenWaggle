import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import type { LinkedChangeRequestProviderId } from '@shared/types/linked-change-request'
import type { ComponentType } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { ChangeRequestMentionsStatus } from '../hooks/useChangeRequestMentions'
import type { MentionCandidate } from '../lib/change-request-mention-items'
import type { MentionAnchor, MentionPanelProps } from '../model/chunk-peers'
import {
  ChangeRequestStateGlyph,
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

function MentionRow({
  item,
  highlighted,
  onSelect,
}: {
  readonly item: MentionCandidate
  readonly highlighted: boolean
  readonly onSelect: (item: MentionCandidate) => void
}) {
  const state = changeRequestStateLabel(item.state)
  return (
    <Button
      variant="unstyled"
      type="button"
      data-highlighted={highlighted}
      title={[item.title, state, item.author].filter(Boolean).join(' · ')}
      className={cn(
        'flex min-h-8 w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left text-sm',
        highlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover',
      )}
      onMouseDown={(event) => {
        event.preventDefault()
        onSelect(item)
      }}
    >
      <ChangeRequestStateGlyph state={item.state} {...(state ? { label: state } : {})} />
      {item.number === null ? null : (
        <span className="shrink-0 tabular-nums text-text-tertiary">
          {changeRequestNumberText(item.provider, item.number)}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-text-primary">{item.title}</span>
      {item.linked ? (
        <span className="shrink-0 text-xs text-text-tertiary">Linked</span>
      ) : item.author === null ? null : (
        <span className="max-w-24 shrink-0 truncate text-xs text-text-tertiary">{item.author}</span>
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
