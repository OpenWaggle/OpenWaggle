import { match } from '@openwaggle/ts-match'
import { CircleDot, GitPullRequest, type LucideIcon } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import { cn } from '@/shared/lib/cn'
import { formatShortcutBinding } from '@/shared/lib/shortcut-display'
import { useChangeRequestFigure } from '@/queries/change-request-page'
import { useAssignedIssuesFigure } from '@/queries/issue-page'
import { Button } from '@/shared/ui/Button'
import { NEXT_TAB_BINDING, PREVIOUS_TAB_BINDING } from '../hooks/usePageKindShortcuts'
import type { NeedsYouCount } from '../lib/needs-you-figure'
import { PAGE_KINDS, type PageKind } from '../state/page-kind-store'

interface KindTabText {
  readonly icon: LucideIcon
  readonly name: string
  /** The name where the bar is too narrow for it. */
  readonly short: string
  /** What the tab's number counts, for a screen reader. */
  readonly counts: (count: NeedsYouCount) => string
  /** The chord that reaches the tab from the other one. */
  readonly chord: typeof PREVIOUS_TAB_BINDING | typeof NEXT_TAB_BINDING
}

/**
 * A tab's keys: Left and Right move to the other tab, and Home and End to the ends, and the tab
 * they reach is selected, as in the page's list tabs (one tab stop for the whole `tablist`).
 */
function moveBetweenKinds(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  const total = PAGE_KINDS.length
  const next = match(event.key)
    .with('ArrowRight', () => (index + 1) % total)
    .with('ArrowLeft', () => (index - 1 + total) % total)
    .with('Home', () => 0)
    .with('End', () => total - 1)
    .otherwise(() => null)
  if (next === null) return
  event.preventDefault()
  const tabs = event.currentTarget.closest('[role="tablist"]')?.querySelectorAll('[role="tab"]')
  const target = tabs?.item(next)
  if (target instanceof HTMLButtonElement) {
    target.focus()
    target.click()
  }
}

const KIND_TABS: Readonly<Record<PageKind, KindTabText>> = {
  'pull-requests': {
    icon: GitPullRequest,
    name: 'Pull requests',
    short: 'PRs',
    counts: ({ count }) => `${String(count)} waiting on your review`,
    chord: PREVIOUS_TAB_BINDING,
  },
  issues: {
    icon: CircleDot,
    name: 'Issues',
    short: 'Issues',
    counts: ({ count }) => `${String(count)} assigned to you`,
    chord: NEXT_TAB_BINDING,
  },
}

function KindTab({
  kind,
  selected,
  index,
  idPrefix,
  count,
  onSelect,
}: {
  readonly kind: PageKind
  readonly selected: boolean
  readonly index: number
  readonly idPrefix: string
  readonly count: NeedsYouCount | null
  readonly onSelect: (kind: PageKind) => void
}) {
  const { icon: Icon, name, short, counts, chord } = KIND_TABS[kind]
  const shown = count === null ? null : `${String(count.count)}${count.capped ? '+' : ''}`
  return (
    <Button
      id={`${idPrefix}-tab-${kind}`}
      variant="unstyled"
      role="tab"
      aria-selected={selected}
      aria-controls={`${idPrefix}-panel`}
      aria-label={count === null ? name : `${name}, ${counts(count)}`}
      tabIndex={selected ? 0 : -1}
      title={`${name} (${formatShortcutBinding(chord)})`}
      data-page-kind={kind}
      onClick={() => onSelect(kind)}
      onKeyDown={(event) => moveBetweenKinds(event, index)}
      className={cn(
        'flex items-center gap-1.5 rounded-t-lg border border-b-0 px-3 py-2 text-sm whitespace-nowrap',
        selected
          ? 'border-border bg-bg font-medium text-text-primary'
          : 'border-transparent text-text-tertiary hover:bg-bg-hover hover:text-text-secondary',
      )}
    >
      {/* Under the bar's narrow width the tabs take their short names, and the tools their icons. */}
      <Icon aria-hidden="true" className="size-3.5 shrink-0 @max-[35rem]/page-bar:hidden" />
      <span aria-hidden="true" className="@max-[35rem]/page-bar:hidden">
        {name}
      </span>
      <span aria-hidden="true" className="hidden @max-[35rem]/page-bar:inline">
        {short}
      </span>
      {shown === null ? null : (
        <span
          aria-hidden="true"
          className={cn(
            'rounded-full bg-bg-tertiary px-1.5 text-xs tabular-nums',
            selected ? 'text-accent' : 'text-text-tertiary',
          )}
        >
          {shown}
        </span>
      )}
    </Button>
  )
}

/**
 * The page's two tabs, in the frame's bar where the page's name would be: "Pull requests 3 |
 * Issues 2" (the numbers are what waits on the person on each), as the tabs of a browser whose
 * selected one is the page below it. A real tablist: one tab stop, Left and Right move between
 * the tabs, and the tabs' tooltips name the shortcuts that do too.
 */
export function PageKindTabs({
  kind,
  idPrefix,
  onSelect,
}: {
  readonly kind: PageKind
  readonly idPrefix: string
  readonly onSelect: (kind: PageKind) => void
}) {
  // The tabs' numbers are the Sidebar figure's two parts (`PullRequestsFigure` adds them).
  const { figure } = useChangeRequestFigure()
  const issues = useAssignedIssuesFigure()
  const reviews: NeedsYouCount | null =
    figure === null || figure.hosts.length === 0
      ? null
      : { count: figure.count, capped: figure.capped }
  const countOf: Readonly<Record<PageKind, NeedsYouCount | null>> = {
    'pull-requests': reviews,
    issues,
  }
  return (
    <div
      role="tablist"
      aria-label="Pull requests and issues"
      className="no-drag flex min-w-0 gap-0.5"
    >
      {PAGE_KINDS.map((entry, index) => (
        <KindTab
          key={entry}
          kind={entry}
          selected={entry === kind}
          index={index}
          idPrefix={idPrefix}
          count={countOf[entry]}
          onSelect={onSelect}
        />
      ))}
    </div>
  )
}
