import { USAGE_COST_LAYOUTS, type UsageCostLayout } from '@shared/types/usage-cost'
import { match } from '@diegogbrisa/ts-match'
import { type KeyboardEvent, useEffect, useId } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { useUsageCostProjects } from '../hooks/use-usage-cost-projects'
import { formatTimestampLabel } from '../lib/usage-cost-format'
import { sumBuckets } from '../lib/usage-cost-projects'
import { useUsageCostPageStore } from '../state/usage-cost-page-store'
import { useUsageCostPreferencesStore } from '../state/usage-cost-preferences-store'
import { UsageCostHeader } from './UsageCostHeader'
import { UsageCostHivesTab } from './UsageCostHivesTab'
import { UsageCostModelsTab } from './UsageCostModelsTab'
import { UsageCostProjectsTab } from './UsageCostProjectsTab'
import { UsageCostTotalsStrip } from './UsageCostTotalsStrip'
import { formatTierSummary, originLabel } from './usage-cost-parts'

const LAYOUT_LABELS = {
  projects: 'Projects',
  models: 'Models',
  hives: 'Hives & sessions',
} as const satisfies Record<UsageCostLayout, string>

/**
 * The Usage & Cost page's body (docs/specs/usage-cost-layouts.md). It opens in the Sidebar page
 * frame, which names it and holds the window's drag region (ADR 0093). The frame renders at once;
 * each Usage layout reads its own answer the first time its tab opens.
 */
export function UsageCostPageView() {
  // Ticked projects, the pinned day and the origin last one visit.
  useEffect(() => () => useUsageCostPageStore.getState().reset(), [])

  return (
    <div className="@container/usage size-full overflow-y-auto bg-bg">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-6">
        <UsageCostHeader />
        <UsageCostTotalsStrip />
        <UsageCostLayoutTabs />
        <UsageCostFooter />
      </div>
    </div>
  )
}

function moveBetweenTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  const step = match(event.key)
    .with('ArrowRight', () => 1)
    .with('ArrowLeft', () => -1)
    .otherwise(() => null)
  if (step === null) return
  event.preventDefault()
  const tabs = event.currentTarget.closest('[role="tablist"]')?.querySelectorAll('[role="tab"]')
  const count = USAGE_COST_LAYOUTS.length
  const next = tabs?.item((index + step + count) % count)
  if (next instanceof HTMLButtonElement) {
    next.focus()
    next.click()
  }
}

function UsageCostLayoutTabs() {
  const layout = useUsageCostPreferencesStore((state) => state.layout)
  const setLayout = useUsageCostPreferencesStore((state) => state.setLayout)
  const idPrefix = useId()
  const tabId = (shown: UsageCostLayout) => `${idPrefix}-tab-${shown}`
  const panelId = `${idPrefix}-panel`

  return (
    <div className="flex flex-col gap-5">
      <div role="tablist" aria-label="Usage layout" className="flex gap-1 border-b border-border">
        {USAGE_COST_LAYOUTS.map((shown, index) => (
          <Button
            key={shown}
            id={tabId(shown)}
            variant="unstyled"
            role="tab"
            aria-selected={shown === layout}
            aria-controls={panelId}
            tabIndex={shown === layout ? 0 : -1}
            onClick={() => setLayout(shown)}
            onKeyDown={(event) => moveBetweenTabs(event, index)}
            className={cn(
              '-mb-px border-b-2 px-3 py-2 text-sm',
              shown === layout
                ? 'border-accent text-text-primary'
                : 'border-transparent text-text-tertiary hover:text-text-secondary',
            )}
          >
            {LAYOUT_LABELS[shown]}
          </Button>
        ))}
      </div>
      <div role="tabpanel" id={panelId} aria-labelledby={tabId(layout)}>
        {match(layout)
          .with('projects', () => <UsageCostProjectsTab />)
          .with('models', () => <UsageCostModelsTab />)
          .with('hives', () => <UsageCostHivesTab />)
          .exhaustive()}
      </div>
    </div>
  )
}

function UsageCostFooter() {
  const { layout, chosen } = useUsageCostProjects()
  const origin = useUsageCostPageStore((state) => state.origin)
  const data = layout.data
  if (data === null) return null
  const fresh = data.scannedFiles - data.scannedFilesCached

  return (
    <footer className="pb-4 text-xs text-text-tertiary">
      Updated {formatTimestampLabel(data.generatedAtMs)} · {formatTierSummary(sumBuckets(chosen))} ·
      Origin: {originLabel(origin)}.
      {data.scannedFiles > 0
        ? ` ${fresh} scanned · ${data.scannedFilesCached} cached · ${data.scanDurationMs} ms`
        : null}
    </footer>
  )
}
