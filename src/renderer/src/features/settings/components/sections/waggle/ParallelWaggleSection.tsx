import type { ProviderInfo } from '@shared/types/llm'
import type { Settings } from '@shared/types/settings'
import { GitBranch } from 'lucide-react'
import { useSelectableModels } from '@/features/providers/hooks'
import { useDefaultLineups } from '../../../hooks/useDefaultLineups'
import { useLineups } from '../../../hooks/useLineups'
import { useParallelWaggleDefaults } from '../../../hooks/useParallelWaggleDefaults'
import { defaultTag } from '../../../lib/default-lineup'
import { lineupModelEntry, lineupModelThinkingLevels, newLineupInput } from '../../../lib/lineups'
import { DefaultLineupControl } from './DefaultLineupControl'
import { StaleDefaultNotice } from './StaleDefaultNotice'
import { LineupCards } from './LineupCards'
import { LineupEditor } from './LineupEditor'
import { RunningAndFusingPanel } from './RunningAndFusingPanel'
import { WaggleModeSection, WaggleSubheading } from './waggle-page-primitives'

function ErrorLine({ message }: { readonly message: string | null }) {
  if (!message) return null
  return (
    <p
      role="alert"
      className="m-0 rounded-lg border border-error/25 bg-error/6 px-3 py-2 text-sm text-error-text"
    >
      {message}
    </p>
  )
}

/**
 * Parallel Waggle on the Waggle Mode page: the Lineups as cards with the selected one's editor,
 * and "Running and fusing", which applies to every Parallel Waggle. A new Parallel Waggle in the
 * composer always starts empty; a Lineup only fills its models in.
 */
export function ParallelWaggleSection({
  settings,
  providerModels,
}: {
  readonly settings: Settings
  readonly providerModels: ProviderInfo[]
}) {
  const lineups = useLineups()
  const running = useParallelWaggleDefaults()
  const defaults = useDefaultLineups()
  // Auto picks a model for each request, so it is neither an Attempt nor a Fusion model.
  const selectableModels = useSelectableModels(settings, providerModels)
  const { selected } = lineups

  function createLineup() {
    // A Lineup holds at least one model: start with the Session's own if it is offered.
    const first =
      selectableModels.find((model) => model.id === settings.selectedModel) ?? selectableModels[0]
    if (!first) return
    void lineups.createLineup(
      newLineupInput(
        lineupModelEntry(first.id, lineupModelThinkingLevels(providerModels, first.id)),
      ),
    )
  }

  return (
    <WaggleModeSection
      icon={<GitBranch className="size-4 text-text-tertiary" />}
      title="Parallel Waggle"
      description="A new Parallel Waggle starts empty. Save lineups here to start from one in the composer. The default lineup is where Ask other models starts."
    >
      <ErrorLine message={lineups.error ?? defaults.error} />
      <StaleDefaultNotice defaults={defaults} />
      <LineupCards
        lineups={lineups.lineups}
        providerModels={providerModels}
        selectedId={selected?.id ?? null}
        canCreate={selectableModels.length > 0}
        tagOf={(lineup) => defaultTag(lineup.id, defaults, defaults.projectPath !== null)}
        onSelect={lineups.select}
        onCreate={createLineup}
      />
      {selected ? (
        <LineupEditor
          lineup={selected}
          providerModels={providerModels}
          selectableModels={selectableModels}
          defaultControl={<DefaultLineupControl lineup={selected} defaults={defaults} />}
          onEdit={lineups.edit}
          onDuplicate={() => void lineups.duplicateSelected()}
          onDelete={() => void lineups.deleteSelected()}
        />
      ) : null}
      <div>
        <WaggleSubheading>Running and fusing</WaggleSubheading>
        <ErrorLine message={running.error} />
        <RunningAndFusingPanel
          defaults={running.defaults}
          loaded={running.loaded}
          providerModels={providerModels}
          selectableModels={selectableModels}
          onChange={(patch) => void running.update(patch)}
        />
      </div>
    </WaggleModeSection>
  )
}
