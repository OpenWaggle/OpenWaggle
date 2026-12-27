import { type KeyboardEvent, type ReactNode, useEffect, useId, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { DetailTab, DetailTabCount } from '../model/detail-tab'

const TAB_LABEL: Readonly<Record<DetailTab, string>> = {
  conversation: 'Conversation',
  code: 'Code',
  checks: 'Checks',
  commits: 'Commits',
}

const TAB_KEYS: ReadonlySet<string> = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End'])

function targetIndex(key: string, index: number, count: number) {
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return (index + (key === 'ArrowRight' ? 1 : -1) + count) % count
}

/** Left and Right move to the previous and next tab, wrapping; Home and End to the ends. */
function moveBetweenTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  if (!TAB_KEYS.has(event.key)) return
  event.preventDefault()
  const tabs = event.currentTarget.closest('[role="tablist"]')?.querySelectorAll('[role="tab"]')
  const target = tabs?.item(targetIndex(event.key, index, tabs.length))
  if (target instanceof HTMLButtonElement) {
    target.focus()
    target.click()
  }
}

/** Which tabs scroll inside their panel; the others fill it and scroll their own parts. */
const SCROLLS_IN_PANEL: ReadonlySet<DetailTab> = new Set(['conversation', 'commits'])

/** A panel scrolls itself, or its body fills it and scrolls its own parts. */
function scrollClass(tab: DetailTab) {
  return SCROLLS_IN_PANEL.has(tab) ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden'
}

/**
 * Conversation, Code, Checks and Commits, as the inspector draws its tabs, each where the host can
 * fill it (`tabs`, from `detailTabsFor`). A tab's body mounts the first time it is shown and stays
 * mounted while the request is open, so each keeps its scroll position. Each panel is a size
 * container, so a body lays itself out from its own width. With one tab there is nothing to
 * choose, so no strip is drawn: its body stands alone under the header.
 */
export function DetailTabs({
  tabs,
  selected,
  onSelect,
  counts,
  renderTab,
}: {
  /** The tabs the host can fill, in order; `selected` is one of them. */
  readonly tabs: readonly DetailTab[]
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
  // The chosen tab is scrolled into the strip, also when it was chosen by the page's link, and
  // again once the counts arrive and widen the tabs.
  const countsText = tabs.map((tab) => counts[tab]?.text ?? '').join(' ')
  useEffect(() => {
    document
      .getElementById(`${idPrefix}-tab-${selected}`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [idPrefix, selected, countsText])
  const alone = tabs.length === 1
  return (
    <div className="@container/tabs flex min-h-0 flex-1 flex-col">
      {/*
       * The strip scrolls sideways when the four tabs and their counts do not fit, and fades at
       * the edge it can scroll toward. Its inset sits on the row inside the scroller, so the last
       * tab keeps it too once the strip scrolls, and the scroll padding keeps it when a tab is
       * scrolled into view by a few pixels. The line under the tabs stays whole: it is drawn
       * outside the scroller, which overlaps it so the chosen tab's underline covers it.
       */}
      {alone ? null : (
        <div className="shrink-0 border-b border-border">
          <div className="edge-fade-x -mb-px scroll-px-2 overflow-x-auto @max-md/tabs:scroll-px-1.5 overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div
              role="tablist"
              aria-label="Request details"
              // A narrow strip (the list beside a 1024px window, 388px) draws its tabs closer, so four
              // with three-figure counts fit without the fade (#743: 404px before, 384px now).
              className="flex w-max min-w-full gap-1 px-2 @max-md/tabs:gap-0 @max-md/tabs:px-1.5"
            >
              {tabs.map((tab, index) => {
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
                      'flex h-9 shrink-0 items-center gap-1.5 border-b-2 px-2 text-sm @max-md/tabs:gap-1 @max-md/tabs:px-1',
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
          </div>
        </div>
      )}
      {tabs.map((tab) =>
        mounted.has(tab) ? (
          <div
            key={tab}
            id={`${idPrefix}-panel-${tab}`}
            role={alone ? undefined : 'tabpanel'}
            aria-labelledby={alone ? undefined : `${idPrefix}-tab-${tab}`}
            hidden={tab !== selected}
            className={cn(
              '@container min-h-0 flex-1',
              scrollClass(tab),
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
