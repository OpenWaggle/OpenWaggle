import { Bot, GitCompareArrows, X } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { HiveAgentCount } from '../lib/hive-agent-presentation'
import { showWholeHive, useHivePanelViewStore } from '../state/hive-panel-view-store'
import { loadedCount } from './HiveStateView'

// shrink-0 and whitespace-nowrap: only the agent summary beside them gives up width, by truncating.
const TOGGLE_CLASS =
  'shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs transition-colors hover:bg-bg-hover hover:text-text-primary'

function toggleClass(pressed: boolean) {
  return cn(
    TOGGLE_CLASS,
    pressed ? 'border-accent/60 text-text-primary' : 'border-border text-text-secondary',
  )
}

/** "Show all": leaves the Running only filter for the whole Hive (#639). */
export function HiveShowAllButton() {
  return (
    <Button variant="unstyled" className={toggleClass(false)} onClick={showWholeHive}>
      Show all
    </Button>
  )
}

/** "reviewer ×6 · planner ×2": which Agent definitions this Hive's Sessions run. */
function HiveAgentSummary({
  agents,
  partial,
}: {
  readonly agents: readonly HiveAgentCount[]
  readonly partial: boolean
}) {
  if (agents.length === 0) return null
  const parts = agents.map((agent) => `${agent.name} ×${loadedCount(agent.count, partial)}`)
  return (
    <span
      data-hive-agent-summary=""
      className="mr-auto flex min-w-0 items-center gap-1.5 text-xs text-info-text"
    >
      <Bot aria-hidden="true" className="size-3.5 shrink-0" />
      <span aria-hidden="true" className="truncate" title={parts.join(' · ')}>
        {parts.join(' · ')}
      </span>
      <span className="sr-only">Agent definitions in this Hive: {parts.join(', ')}</span>
    </span>
  )
}

/**
 * The Running only filter as a removable chip, "Running only · 2" (#639). Its count is the running
 * Workers listed, `+` while more pages of the Hive are unread.
 */
function HiveRunningOnlyChip({
  count,
  partial,
}: {
  readonly count: number
  readonly partial: boolean
}) {
  return (
    <span
      data-qa="hive-running-only-chip"
      className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-accent/60 py-0.5 pr-0.5 pl-2 text-xs text-text-primary"
    >
      <GitCompareArrows aria-hidden="true" className="size-3 text-progress" />
      <span>Running only · {loadedCount(count, partial)}</span>
      <Button
        variant="unstyled"
        aria-label="Remove Running only filter"
        title="Show all"
        className="flex size-4 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-bg-hover hover:text-text-secondary"
        onClick={showWholeHive}
      >
        <X aria-hidden="true" className="size-3" />
      </Button>
    </span>
  )
}

/** The view toggles: "By next actor" for the groups (issue 380), "Show archived" for the tree (#377). */
function HiveViewToggles() {
  const view = useHivePanelViewStore((state) => state.view)
  const showArchived = useHivePanelViewStore((state) => state.showArchived)
  const setView = useHivePanelViewStore((state) => state.setView)
  const setShowArchived = useHivePanelViewStore((state) => state.setShowArchived)
  const grouped = view === 'by-next-actor'
  return (
    <>
      {grouped ? null : (
        <Button
          variant="unstyled"
          aria-pressed={showArchived}
          className={toggleClass(showArchived)}
          onClick={() => setShowArchived(!showArchived)}
        >
          Show archived
        </Button>
      )}
      <Button
        variant="unstyled"
        aria-pressed={grouped}
        className={toggleClass(grouped)}
        onClick={() => setView(grouped ? 'tree' : 'by-next-actor')}
      >
        By next actor
      </Button>
    </>
  )
}

/**
 * The panel's toolbar. Under the Running only filter (`runningCount` set) it shows the filter's
 * chip and Show all in place of the view toggles, which apply to the whole Hive; with nothing
 * running, the empty list offers Show all instead.
 */
export function HivePanelToolbar({
  agents,
  partial,
  runningCount,
}: {
  readonly agents: readonly HiveAgentCount[]
  readonly partial: boolean
  /** Running Workers listed under the Running only filter; null while it is off. */
  readonly runningCount: number | null
}) {
  return (
    <div className="flex shrink-0 items-center justify-end gap-1.5 border-b border-border px-3 py-1.5">
      <HiveAgentSummary agents={agents} partial={partial} />
      {runningCount === null ? (
        <HiveViewToggles />
      ) : (
        <>
          <HiveRunningOnlyChip count={runningCount} partial={partial} />
          {runningCount > 0 ? <HiveShowAllButton /> : null}
        </>
      )}
    </div>
  )
}
