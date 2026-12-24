import type { VcsChangeRequestDetails } from '@shared/types/git'
import { useQuery } from '@tanstack/react-query'
import { type KeyboardEvent, type ReactNode, useId, useState } from 'react'
import {
  changeRequestChecksQueryOptions,
  changeRequestConversationQueryOptions,
} from '@/queries/change-request-reads'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { failedCheckCount } from '../model/change-request-check-groups'
import { unresolvedThreadCount } from '../model/change-request-conversation-items'
import { INSPECTOR_TABS, type InspectorTab } from '../model/inspector-tab'

const TAB_LABEL: Readonly<Record<InspectorTab, string>> = {
  overview: 'Overview',
  checks: 'Checks',
  conversation: 'Conversation',
}

/**
 * The tab badges' counts without starting a read: a tab's own body reads when it is first shown,
 * and until then the request's snapshot stands in.
 */
function useTabCounts(url: string, details: VcsChangeRequestDetails) {
  const checks = useQuery({ ...changeRequestChecksQueryOptions(url), enabled: false }).data
  const conversation = useQuery({
    ...changeRequestConversationQueryOptions(url),
    enabled: false,
  }).data
  return {
    failed: failedCheckCount(checks?.ok === true ? checks.value.checks : details.checks),
    unresolved:
      conversation?.ok === true
        ? unresolvedThreadCount(conversation.value)
        : (details.unresolvedReviewThreadsCount ?? 0),
  }
}

const TAB_KEYS: ReadonlySet<string> = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End'])

/** Left and Right move to the previous and next tab, wrapping; Home and End to the ends. */
function moveBetweenTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  if (!TAB_KEYS.has(event.key)) return
  event.preventDefault()
  const count = INSPECTOR_TABS.length
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? count - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + count) % count
  const tabs = event.currentTarget.closest('[role="tablist"]')?.querySelectorAll('[role="tab"]')
  const target = tabs?.item(next)
  if (target instanceof HTMLButtonElement) {
    target.focus()
    target.click()
  }
}

function TabBadge({ count, tone }: { readonly count: number; readonly tone: string }) {
  if (count === 0) return null
  return (
    <span className={cn('rounded-full px-1.5 text-xs tabular-nums', tone)} aria-hidden="true">
      {count}
    </span>
  )
}

/**
 * Overview, Checks and Conversation. A tab's body mounts the first time it is shown, which is
 * when its data is read, and stays mounted while the request is open, so each keeps its scroll
 * position and folds. Each body scrolls on its own and sizes itself from this container.
 */
export function ChangeRequestInspectorTabs({
  url,
  details,
  selected,
  onSelect,
  renderTab,
}: {
  readonly url: string
  readonly details: VcsChangeRequestDetails
  readonly selected: InspectorTab
  readonly onSelect: (tab: InspectorTab) => void
  readonly renderTab: (tab: InspectorTab) => ReactNode
}) {
  const idPrefix = useId()
  const [visited, setVisited] = useState<ReadonlySet<InspectorTab>>(() => new Set([selected]))
  const mounted = visited.has(selected) ? visited : new Set([...visited, selected])
  const counts = useTabCounts(url, details)
  const select = (tab: InspectorTab) => {
    setVisited(new Set([...mounted, tab]))
    onSelect(tab)
  }
  const accessibleLabel = (tab: InspectorTab) => {
    if (tab === 'checks' && counts.failed > 0) return `Checks, ${String(counts.failed)} failed`
    if (tab === 'conversation' && counts.unresolved > 0) {
      return `Conversation, ${String(counts.unresolved)} unresolved`
    }
    return undefined
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        role="tablist"
        aria-label="Request details"
        className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-border px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {INSPECTOR_TABS.map((tab, index) => (
          <Button
            key={tab}
            id={`${idPrefix}-tab-${tab}`}
            variant="unstyled"
            role="tab"
            aria-selected={tab === selected}
            aria-controls={mounted.has(tab) ? `${idPrefix}-panel-${tab}` : undefined}
            aria-label={accessibleLabel(tab)}
            tabIndex={tab === selected ? 0 : -1}
            onClick={() => select(tab)}
            onKeyDown={(event) => moveBetweenTabs(event, index)}
            className={cn(
              '-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-2 py-2 text-sm',
              tab === selected
                ? 'border-accent text-text-primary'
                : 'border-transparent text-text-tertiary hover:text-text-secondary',
            )}
          >
            {TAB_LABEL[tab]}
            {tab === 'checks' ? (
              <TabBadge count={counts.failed} tone="bg-error/10 text-error-text" />
            ) : null}
            {tab === 'conversation' ? (
              <TabBadge count={counts.unresolved} tone="bg-bg-hover text-text-secondary" />
            ) : null}
          </Button>
        ))}
      </div>
      {INSPECTOR_TABS.map((tab) =>
        mounted.has(tab) ? (
          <div
            key={tab}
            id={`${idPrefix}-panel-${tab}`}
            role="tabpanel"
            aria-labelledby={`${idPrefix}-tab-${tab}`}
            hidden={tab !== selected}
            className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            {renderTab(tab)}
          </div>
        ) : null,
      )}
    </div>
  )
}
