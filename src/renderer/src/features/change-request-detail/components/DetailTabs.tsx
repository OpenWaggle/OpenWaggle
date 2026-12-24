import { type KeyboardEvent, type ReactNode, useId, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { DETAIL_TABS, type DetailTab, type DetailTabCount } from '../model/detail-tab'

const TAB_LABEL: Readonly<Record<DetailTab, string>> = {
  conversation: 'Conversation',
  code: 'Code',
  checks: 'Checks',
  commits: 'Commits',
}

const TAB_KEYS: ReadonlySet<string> = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End'])

function targetIndex(key: string, index: number) {
  const count = DETAIL_TABS.length
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return (index + (key === 'ArrowRight' ? 1 : -1) + count) % count
}

/** Left and Right move to the previous and next tab, wrapping; Home and End to the ends. */
function moveBetweenTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  if (!TAB_KEYS.has(event.key)) return
  event.preventDefault()
  const tabs = event.currentTarget.closest('[role="tablist"]')?.querySelectorAll('[role="tab"]')
  const target = tabs?.item(targetIndex(event.key, index))
  if (target instanceof HTMLButtonElement) {
    target.focus()
    target.click()
  }
}

/** Which tabs scroll inside their panel; the others fill it and scroll their own parts. */
const SCROLLS_IN_PANEL: ReadonlySet<DetailTab> = new Set(['conversation', 'commits'])

/**
 * Conversation, Code, Checks and Commits, as the inspector draws its tabs. A tab's body mounts the
 * first time it is shown and stays mounted while the request is open, so each keeps its scroll
 * position. Each panel is a size container, so a body lays itself out from its own width.
 */
export function DetailTabs({
  selected,
  onSelect,
  counts,
  renderTab,
}: {
  readonly selected: DetailTab
  readonly onSelect: (tab: DetailTab) => void
  readonly counts: Readonly<Partial<Record<DetailTab, DetailTabCount>>>
  readonly renderTab: (tab: DetailTab) => ReactNode
}) {
  const idPrefix = useId()
  const [visited, setVisited] = useState<ReadonlySet<DetailTab>>(() => new Set([selected]))
  const mounted = visited.has(selected) ? visited : new Set([...visited, selected])
  const select = (tab: DetailTab) => {
    setVisited(new Set([...mounted, tab]))
    onSelect(tab)
  }
  return (
    <div className="@container/tabs flex min-h-0 flex-1 flex-col">
      <div
        role="tablist"
        aria-label="Request details"
        // A narrow strip (the list beside a 1024px window) draws its tabs closer, so the four fit
        // with their counts; a longer count still scrolls the strip.
        className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden @max-md/tabs:gap-0 @max-md/tabs:px-1"
      >
        {DETAIL_TABS.map((tab, index) => {
          const count = counts[tab]
          return (
            <Button
              key={tab}
              id={`${idPrefix}-tab-${tab}`}
              variant="unstyled"
              role="tab"
              aria-selected={tab === selected}
              aria-controls={mounted.has(tab) ? `${idPrefix}-panel-${tab}` : undefined}
              aria-label={count ? `${TAB_LABEL[tab]}, ${count.spoken}` : undefined}
              tabIndex={tab === selected ? 0 : -1}
              onClick={() => select(tab)}
              onKeyDown={(event) => moveBetweenTabs(event, index)}
              className={cn(
                '-mb-px flex h-9 shrink-0 items-center gap-1.5 border-b-2 px-2 text-sm @max-md/tabs:gap-1 @max-md/tabs:px-1.5',
                tab === selected
                  ? 'border-accent text-text-primary'
                  : 'border-transparent text-text-tertiary hover:text-text-secondary',
              )}
            >
              {TAB_LABEL[tab]}
              {count ? (
                <span
                  aria-hidden="true"
                  className={cn('text-xs tabular-nums', count.tone ?? 'text-text-tertiary')}
                >
                  {count.text}
                </span>
              ) : null}
            </Button>
          )
        })}
      </div>
      {DETAIL_TABS.map((tab) =>
        mounted.has(tab) ? (
          <div
            key={tab}
            id={`${idPrefix}-panel-${tab}`}
            role="tabpanel"
            aria-labelledby={`${idPrefix}-tab-${tab}`}
            hidden={tab !== selected}
            className={cn(
              '@container min-h-0 flex-1',
              SCROLLS_IN_PANEL.has(tab) ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden',
              tab === selected && 'flex flex-col',
            )}
          >
            {renderTab(tab)}
          </div>
        ) : null,
      )}
    </div>
  )
}
