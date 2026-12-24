import type { ProviderInfo } from '@shared/types/llm'
import type { Lineup } from '@shared/types/parallel-waggle'
import { Plus } from 'lucide-react'
import { ProviderModelIcon } from '@/features/providers/components'
import { attemptsLabel } from '@/shared/lib/attempts-label'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { lineupModelsLine, lineupName, lineupProviders, totalAttempts } from '../../../lib/lineups'

const CARD_CLASS = 'flex min-h-28 gap-2 rounded-xl border p-4 text-left transition-colors'

function LineupCard({
  lineup,
  providerModels,
  selected,
  tag,
  onSelect,
}: {
  readonly lineup: Lineup
  readonly providerModels: readonly ProviderInfo[]
  readonly selected: boolean
  /** Its place in the defaults ("Default", "Project default"), when it has one. */
  readonly tag: string | null
  readonly onSelect: () => void
}) {
  return (
    <Button
      variant="unstyled"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        CARD_CLASS,
        'flex-col items-stretch',
        selected
          ? 'border-text-tertiary bg-bg-tertiary'
          : 'border-border-light bg-bg-secondary hover:border-text-muted',
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-semibold text-text-primary">
          {lineupName(lineup)}
        </span>
        {tag ? (
          <span className="shrink-0 rounded-full border border-border-light px-2 py-px text-xs text-text-tertiary">
            {tag}
          </span>
        ) : null}
      </span>
      <span className="flex items-center gap-1.5 text-text-secondary">
        {lineupProviders(lineup.models).map((provider) => (
          <ProviderModelIcon key={provider} provider={provider} className="size-3.5" />
        ))}
      </span>
      <span className="line-clamp-2 text-xs text-text-secondary">
        {lineupModelsLine(providerModels, lineup.models)}
      </span>
      <span className="mt-auto text-xs text-text-muted">
        {attemptsLabel(totalAttempts(lineup.models))}
      </span>
    </Button>
  )
}

/** The Lineups as a three-column grid of cards, the selected one raised, and a "New lineup" card. */
export function LineupCards({
  lineups,
  providerModels,
  selectedId,
  canCreate,
  tagOf,
  onSelect,
  onCreate,
}: {
  readonly lineups: readonly Lineup[]
  readonly providerModels: readonly ProviderInfo[]
  readonly selectedId: string | null
  readonly canCreate: boolean
  /** What a Lineup's card says about the defaults: "Default" for the one that is, else null. */
  readonly tagOf: (lineup: Lineup) => string | null
  readonly onSelect: (id: string) => void
  readonly onCreate: () => void
}) {
  return (
    <div className="grid grid-cols-1 gap-3 @min-[640px]/settings:grid-cols-3">
      {lineups.map((lineup) => (
        <LineupCard
          key={lineup.id}
          lineup={lineup}
          providerModels={providerModels}
          selected={lineup.id === selectedId}
          tag={tagOf(lineup)}
          onSelect={() => onSelect(lineup.id)}
        />
      ))}
      <Button
        variant="unstyled"
        disabled={!canCreate}
        onClick={onCreate}
        className={cn(
          CARD_CLASS,
          'flex-row items-center justify-center border-dashed border-border-light text-text-tertiary enabled:hover:text-text-primary',
        )}
      >
        <Plus className="size-3.5" />
        <span className="text-xs font-medium">New lineup</span>
      </Button>
    </div>
  )
}
