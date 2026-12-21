import type { ExtensionContributionFamily } from '@shared/types/extensions'
import type {
  ExtensionContributionFamilyCount,
  PackageContributionSummary,
} from './extension-contribution-summary-model'

const FAMILY_LABELS = {
  commands: 'Commands',
  slashCommands: 'Slash commands',
  routes: 'Routes',
  settingsSections: 'Settings',
  sidePanels: 'Side panels',
  dialogs: 'Dialogs',
  transcriptRenderers: 'Transcript',
  toolRenderers: 'Tools',
  customMessageRenderers: 'Custom messages',
  interactionRenderers: 'Interactions',
  statusWidgets: 'Status',
  sessionSummarySections: 'Session Summary',
} satisfies Record<ExtensionContributionFamily, string>

function positiveCounts(counts: readonly ExtensionContributionFamilyCount[]) {
  return counts.filter((entry) => entry.count > 0)
}

export function PackageContributionDetails({
  summary,
  fallbackCount,
}: {
  readonly summary: PackageContributionSummary | null
  readonly fallbackCount: number
}) {
  if (!summary) {
    return <>{fallbackCount}</>
  }

  const familyCounts = positiveCounts(summary.familyCounts)

  return (
    <div className="space-y-1">
      <div>{summary.totalCount}</div>
      {familyCounts.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {familyCounts.map((entry) => (
            <span
              key={entry.family}
              className="rounded border border-border/70 bg-bg-tertiary px-1.5 py-0.5 text-xs text-text-tertiary"
            >
              {FAMILY_LABELS[entry.family]} {entry.count}
            </span>
          ))}
        </div>
      ) : (
        <span className="text-xs text-text-muted">No families</span>
      )}
    </div>
  )
}
