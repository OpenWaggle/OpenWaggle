import type { MemoryProviderView } from '@shared/types/memory-providers'
import { useQuery } from '@tanstack/react-query'
import { extensionContributionsQueryOptions } from '@/queries/extensions'
import {
  SettingsContributionSlot,
  SettingsContributionSlotBoundary,
} from '../SettingsContributionHost'
import { settingsContributionEntries } from '../settings-contribution-host-model'

/** Memory providers come from extensions installed for all projects (ADR 0097). */
const ALL_PROJECTS: readonly string[] = []

/**
 * The extension's own Settings section that sets the provider up (its `settingsSectionId`), in
 * the provider's row, as Settings > Extensions shows it in the extension's details. Nothing shows
 * until the extension lists the section, such as while it is still starting.
 */
export function MemoryProviderSettings(props: {
  readonly provider: MemoryProviderView & { readonly settingsSectionId: string }
}) {
  const { provider } = props
  const registry = useQuery(extensionContributionsQueryOptions(ALL_PROJECTS))
  const entry = settingsContributionEntries(registry.data ?? null).find(
    (candidate) =>
      candidate.extensionId === provider.extensionId &&
      candidate.contributionId === provider.settingsSectionId,
  )
  if (entry === undefined) return null
  return (
    <div className="mt-2 border-t border-border pt-2">
      <SettingsContributionSlotBoundary entry={entry}>
        <SettingsContributionSlot entry={entry} />
      </SettingsContributionSlotBoundary>
    </div>
  )
}
