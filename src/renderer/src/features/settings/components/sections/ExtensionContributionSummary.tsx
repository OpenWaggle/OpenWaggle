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

const CHIP_CLASS =
  'rounded border border-border/70 bg-bg-tertiary px-1.5 py-0.5 text-xs text-text-tertiary'

/**
 * The package's contributions by family. Memory providers are counted from the manifest: its
 * `trusted.main` registers them, so they are never contribution registry entries.
 */
export function PackageContributionDetails({
  summary,
  fallbackCount,
  memoryProviderCount,
}: {
  readonly summary: PackageContributionSummary | null
  readonly fallbackCount: number
  readonly memoryProviderCount: number
}) {
  if (!summary && memoryProviderCount === 0) {
    return <>{fallbackCount}</>
  }

  const familyCounts = positiveCounts(summary?.familyCounts ?? [])
  const totalCount = (summary?.totalCount ?? fallbackCount) + memoryProviderCount

  return (
    <div className="space-y-1">
      <div>{totalCount}</div>
      {familyCounts.length > 0 || memoryProviderCount > 0 ? (
        <div className="flex flex-wrap gap-1">
          {familyCounts.map((entry) => (
            <span key={entry.family} className={CHIP_CLASS}>
              {FAMILY_LABELS[entry.family]} {entry.count}
            </span>
          ))}
          {memoryProviderCount > 0 ? (
            <span className={CHIP_CLASS}>Memory providers {memoryProviderCount}</span>
          ) : null}
        </div>
      ) : (
        <span className="text-xs text-text-muted">No families</span>
      )}
    </div>
  )
}
