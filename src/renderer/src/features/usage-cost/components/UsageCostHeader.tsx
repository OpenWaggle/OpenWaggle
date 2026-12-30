import type { UsageCostQuery } from '@shared/types/usage-cost'
import { RotateCw } from 'lucide-react'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import {
  useProjectsLayout,
  useRefreshUsageCost,
  useUsageCostIsFetching,
} from '../hooks/use-usage-cost-layout'
import { useUsageCostPageStore } from '../state/usage-cost-page-store'
import {
  type UsageCostMetric,
  useUsageCostPreferencesStore,
} from '../state/usage-cost-preferences-store'

const ORIGIN_OPTIONS: readonly {
  readonly value: UsageCostQuery['origin']
  readonly label: string
}[] = [
  { value: 'all', label: 'All' },
  { value: 'openwaggle', label: 'OpenWaggle' },
  { value: 'other-pi-clients', label: 'pi CLI & other' },
]

const METRIC_OPTIONS: readonly { readonly value: UsageCostMetric; readonly label: string }[] = [
  { value: 'cost', label: 'Cost' },
  { value: 'tokens', label: 'Tokens' },
]

const RANGE_OPTIONS: readonly {
  readonly value: UsageCostQuery['preset']
  readonly label: string
}[] = [
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: '90d', label: '90d' },
  { value: 'all', label: 'All' },
]

/** The page's title and the controls every Usage layout shares. */
export function UsageCostHeader() {
  const origin = useUsageCostPageStore((state) => state.origin)
  const setOrigin = useUsageCostPageStore((state) => state.setOrigin)
  const metric = useUsageCostPreferencesStore((state) => state.metric)
  const setMetric = useUsageCostPreferencesStore((state) => state.setMetric)
  const preset = useUsageCostPreferencesStore((state) => state.preset)
  const setPreset = useUsageCostPreferencesStore((state) => state.setPreset)
  const refresh = useRefreshUsageCost()
  const hasNumbers = useProjectsLayout().data !== null
  const isFetching = useUsageCostIsFetching()
  const updating = isFetching && hasNumbers
  const { spinning, trigger } = useRefreshFeedback(isFetching)

  return (
    <header className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-text-primary">Usage &amp; Cost</h1>
          <p className="mt-1 max-w-xl text-sm text-text-tertiary">
            Token spending from Pi sessions on this machine. Costs are estimates from model rates,
            not your bill.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/* Mounted while empty, so the change to "Updating…" is announced. */}
          <output aria-live="polite" className="text-xs text-text-tertiary">
            {updating ? 'Updating…' : ''}
          </output>
          <Button
            variant="secondary"
            size="icon-sm"
            aria-label="Refresh usage"
            aria-busy={isFetching}
            onClick={() => {
              trigger()
              refresh()
            }}
          >
            <RotateCw
              aria-hidden="true"
              className={cn('size-3.5', spinning && REFRESH_ICON_SPIN_CLASS)}
            />
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedRadioGroup
          label="Session origin"
          options={ORIGIN_OPTIONS}
          value={origin}
          onSelect={setOrigin}
        />
        <span className="flex-1" />
        <SegmentedRadioGroup
          label="Measure"
          options={METRIC_OPTIONS}
          value={metric}
          onSelect={setMetric}
        />
        <SegmentedRadioGroup
          label="Date range"
          options={RANGE_OPTIONS}
          value={preset}
          onSelect={setPreset}
        />
      </div>
    </header>
  )
}
