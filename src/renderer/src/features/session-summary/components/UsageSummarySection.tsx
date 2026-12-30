import {
  PROVIDER_USAGE_NEAR_LIMIT_PERCENT,
  providerUsageLevel,
  type ProviderUsageLevel,
} from '@shared/domain/provider-usage-level'
import { parseModelRef } from '@shared/types/llm'
import type { ProviderUsageReport, ProviderUsageWindow } from '@shared/types/provider-usage'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { providerUsageQueryOptions, refreshProviderUsage } from '@/queries/provider-usage'
import { useNow } from '@/shared/hooks/useNow'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  usageAccountText,
  usagePercentText,
  usageProblemText,
  usageResetText,
  usageUpdatedText,
} from '../model/provider-usage-display'
import { SessionSummarySection } from './SessionSummaryPrimitives'

const PERCENT_MAX = 100

const LEVEL_TAG: Readonly<Record<ProviderUsageLevel, { text: string; className: string } | null>> =
  {
    normal: null,
    'near-limit': { text: 'Near limit', className: 'bg-warning/10 text-warning' },
    'limit-reached': { text: 'Limit reached', className: 'bg-error/10 text-error-text' },
  }

const LEVEL_BAR: Readonly<Record<ProviderUsageLevel, string>> = {
  // Neutral, so the amber brand colour is never mistaken for the Near limit colour.
  normal: 'bg-text-tertiary',
  'near-limit': 'bg-warning',
  'limit-reached': 'bg-error',
}

function UsageWindowRow({
  window,
  now,
}: {
  readonly window: ProviderUsageWindow
  readonly now: number
}) {
  const level = providerUsageLevel(window.usedPercent)
  const tag = LEVEL_TAG[level]
  const reset = usageResetText(window.resetsAt, now)
  const percent = window.usedPercent === null ? null : usagePercentText(window.usedPercent)
  return (
    <div data-usage-window={window.id} className="space-y-1 px-2 py-1">
      <div className="flex min-w-0 items-start gap-2">
        {/* The label wraps: beside a tag, "Input tokens per minute" does not fit on one line. */}
        <span className="min-w-0 flex-1 text-sm break-words text-text-secondary">
          {window.label}
        </span>
        {tag ? (
          <span className={cn('mt-0.5 shrink-0 rounded px-1.5 text-xs font-medium', tag.className)}>
            {tag.text}
          </span>
        ) : null}
        <span className="mt-0.5 shrink-0 text-xs text-text-tertiary">
          {percent ?? window.detail}
        </span>
      </div>
      {window.usedPercent === null || percent === null ? null : (
        <>
          <meter
            className="sr-only"
            aria-label={`${window.label} used`}
            min={0}
            max={PERCENT_MAX}
            high={PROVIDER_USAGE_NEAR_LIMIT_PERCENT}
            value={Math.min(window.usedPercent, PERCENT_MAX)}
            aria-valuetext={percent}
          />
          <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-bg-active">
            <div
              className={cn('h-full', LEVEL_BAR[level])}
              style={{ width: `${String(Math.min(window.usedPercent, PERCENT_MAX))}%` }}
            />
          </div>
        </>
      )}
      {(percent !== null && window.detail) || reset ? (
        <div className="flex min-w-0 gap-2 text-xs text-text-tertiary">
          <span className="min-w-0 flex-1 truncate">
            {percent !== null ? (window.detail ?? '') : ''}
          </span>
          {reset ? <span className="shrink-0">{reset}</span> : null}
        </div>
      ) : null}
    </div>
  )
}

function RefreshUsageButton({ providerId }: { readonly providerId: string }) {
  const queryClient = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)
  const [failed, setFailed] = useState(false)
  const { spinning, trigger } = useRefreshFeedback(refreshing)
  const label = failed ? 'Refresh usage (the last refresh failed)' : 'Refresh usage'
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      aria-busy={refreshing}
      aria-disabled={refreshing || undefined}
      onClick={() => {
        if (refreshing) return
        trigger()
        setRefreshing(true)
        refreshProviderUsage(queryClient, providerId)
          .then(() => setFailed(false))
          .catch(() => setFailed(true))
          .finally(() => setRefreshing(false))
      }}
    >
      <RefreshCw
        aria-hidden="true"
        className={cn('size-3.5', spinning && REFRESH_ICON_SPIN_CLASS)}
      />
    </Button>
  )
}

function UsageRows({
  report,
  providerId,
}: {
  readonly report: ProviderUsageReport
  readonly providerId: string
}) {
  const [expanded, setExpanded] = useState(true)
  const now = useNow()
  const updated = usageUpdatedText(report.updatedAt, now)
  return (
    <SessionSummarySection
      id="usage"
      title="Usage"
      expanded={expanded}
      onExpandedChange={setExpanded}
      actions={<RefreshUsageButton providerId={providerId} />}
    >
      <p className="truncate px-2 text-xs text-text-tertiary">{usageAccountText(report)}</p>
      {report.windows.map((window) => (
        <UsageWindowRow key={window.id} window={window} now={now} />
      ))}
      {report.problem ? (
        <p
          role="status"
          className={cn(
            'px-2 text-xs',
            // Waiting for the first reply is not a problem, only a state.
            report.problem.kind === 'no-reply-yet' ? 'text-text-tertiary' : 'text-warning',
          )}
        >
          {usageProblemText(report.problem, report.providerName)}
        </p>
      ) : null}
      {updated ? <p className="px-2 text-xs text-text-tertiary">{updated}</p> : null}
    </SessionSummarySection>
  )
}

/**
 * The Session Summary's Usage section (#511, ADR 0091): how much of the usage allowance of the
 * provider the Session's model uses is spent, one row per usage window, read by the Session Host.
 * It reads again when the Summary opens, every few minutes while it shows, and on Refresh. A
 * provider OpenWaggle has no reader for shows no section, rather than a guess.
 */
export function UsageSummarySection({ model }: { readonly model: string | undefined }) {
  const providerId = model ? parseModelRef(model)?.provider : undefined
  if (!providerId) return null
  return <ProviderUsageSection providerId={providerId} />
}

function ProviderUsageSection({ providerId }: { readonly providerId: string }) {
  const { data } = useQuery(providerUsageQueryOptions(providerId))
  if (!data) return null
  return <UsageRows key={providerId} report={data} providerId={providerId} />
}
