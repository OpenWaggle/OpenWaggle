import { match } from '@openwaggle/ts-match'
import { CircleDot, GitPullRequest, type LucideIcon } from 'lucide-react'
import { type KeyboardEvent, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { formatAriaShortcutBinding, formatShortcutBinding } from '@/shared/lib/shortcut-display'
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

type KindNumbers = Readonly<Record<PageKind, number | null>>

const NOT_READ: KindNumbers = { 'pull-requests': null, issues: null }

/**
 * The tab the person is not on that holds more than when they last looked at it (or, for a tab
 * they have not opened yet, than the page first read): a dot on it says so. The number a tab holds
 * when it is on screen is what it last showed; the other tab's is what it had when they left.
 */
function useUnseenKinds(kind: PageKind, counts: Readonly<Record<PageKind, NeedsYouCount | null>>) {
  const [looked, setLooked] = useState<KindNumbers>(NOT_READ)
  const now: KindNumbers = {
    'pull-requests': counts['pull-requests']?.count ?? null,
    issues: counts.issues?.count ?? null,
  }
  const next: KindNumbers = {
    'pull-requests': lookedAt('pull-requests', kind, looked, now),
    issues: lookedAt('issues', kind, looked, now),
  }
  // State derived from what was read, set as the page renders (React's adjust-during-render form).
  if (next['pull-requests'] !== looked['pull-requests'] || next.issues !== looked.issues) {
    setLooked(next)
  }
  return (entry: PageKind) => {
    const seen = looked[entry]
    const current = now[entry]
    return entry !== kind && seen !== null && current !== null && current > seen
  }
}

/**
 * What a tab held when the person last looked at it: what it holds now while it is on screen; the
 * other tab keeps its number from when they left, and a number that fell lowers it, so what comes
 * after the fall is news again.
 */
function lookedAt(entry: PageKind, shown: PageKind, looked: KindNumbers, now: KindNumbers) {
  const current = now[entry]
  const before = looked[entry]
  if (entry === shown || before === null || current === null) return before ?? current
  return Math.min(before, current)
}

function KindTab({
  kind,
  selected,
  index,
  idPrefix,
  count,
  unseen,
  onSelect,
}: {
  readonly kind: PageKind
  readonly selected: boolean
  readonly index: number
  readonly idPrefix: string
  readonly count: NeedsYouCount | null
  /** The tab holds more than the person last saw in it. */
  readonly unseen: boolean
  readonly onSelect: (kind: PageKind) => void
}) {
  const { icon: Icon, name, short, counts, chord } = KIND_TABS[kind]
  const shown = count === null ? null : `${String(count.count)}${count.capped ? '+' : ''}`
  const said = count === null ? name : `${name}, ${counts(count)}`
  return (
    <Button
      id={`${idPrefix}-tab-${kind}`}
      variant="unstyled"
      role="tab"
      aria-selected={selected}
      aria-controls={selected ? `${idPrefix}-panel` : undefined}
      aria-label={unseen ? `${said}, new activity since you looked` : said}
      tabIndex={selected ? 0 : -1}
      aria-keyshortcuts={formatAriaShortcutBinding(chord)}
      title={`${name} (${formatShortcutBinding(chord)})`}
      data-page-kind={kind}
      onClick={() => onSelect(kind)}
      onKeyDown={(event) => moveBetweenKinds(event, index)}
      className={cn(
        'flex items-center gap-1.5 rounded-t-lg border border-b-0 px-3 py-2 text-sm whitespace-nowrap max-md:px-2',
        selected
          ? 'border-border bg-bg font-medium text-text-primary'
          : 'border-transparent text-text-tertiary hover:bg-bg-hover hover:text-text-secondary',
      )}
    >
      {/* In a window as narrow as the sidebar's sheet the tabs take their short names, as the page
          tabs of the design do; the tools give way to their icons by the bar's own width. */}
      <Icon aria-hidden="true" className="size-3.5 shrink-0 max-md:hidden" />
      <span aria-hidden="true" className="max-md:hidden">
        {name}
      </span>
      <span aria-hidden="true" className="hidden max-md:inline">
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
      {unseen ? (
        <span
          aria-hidden="true"
          title="New activity since you looked"
          className="size-1.5 shrink-0 rounded-full bg-accent"
        />
      ) : null}
      {/* The chord that reaches the tab from the other one, where the bar has the room. */}
      <kbd
        aria-hidden="true"
        className="ml-1 hidden rounded border border-border-light px-1 font-mono text-xs text-text-tertiary @min-[44rem]/page-bar:inline"
      >
        {formatShortcutBinding(chord)}
      </kbd>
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
  const unseen = useUnseenKinds(kind, countOf)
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
          unseen={unseen(entry)}
          onSelect={onSelect}
        />
      ))}
    </div>
  )
}
