import type { ProviderInfo } from '@shared/types/llm'
import type { ParallelWaggleDefaults } from '@shared/types/parallel-waggle'
import type { useSelectableModels } from '@/features/providers/hooks'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import { Select } from '@/shared/ui/Select'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { lineupModelName } from '../../../lib/lineups'
import { ModelOptions } from '@/features/providers/components'
import { WagglePanel, WaggleSettingRow } from './waggle-page-primitives'

const WORKSPACE_OPTIONS = [
  { value: 'separate-worktrees', label: 'Separate worktrees' },
  { value: 'shared-folder', label: 'Shared folder' },
] as const

const WORKSPACE_DESCRIPTION: Record<ParallelWaggleDefaults['workspace'], string> = {
  'separate-worktrees': 'Each attempt gets its own worktree, so their changes never collide.',
  'shared-folder':
    'Every attempt edits the same folder. Best for questions and reviews that change no files.',
}

interface RunningAndFusingPanelProps {
  readonly defaults: ParallelWaggleDefaults
  /** False until the Host has answered; the controls wait for it. */
  readonly loaded: boolean
  readonly providerModels: readonly ProviderInfo[]
  readonly selectableModels: ReturnType<typeof useSelectableModels>
  readonly onChange: (patch: Partial<ParallelWaggleDefaults>) => void
}

/**
 * "Running and fusing", which applies to every Parallel Waggle: where Attempts run, whether a
 * Fusion starts by itself, and with which model. A message may override all three.
 */
export function RunningAndFusingPanel({
  defaults,
  loaded,
  providerModels,
  selectableModels,
  onChange,
}: RunningAndFusingPanelProps) {
  // Automatic Fusion needs a model, so turning it on picks one the person can change.
  const firstFusionModel = selectableModels[0]?.id ?? null
  // A Fusion model the picker no longer offers (disabled, or its provider restricted) stays in the
  // select, so the page does not claim another model is set.
  const { fusionModel } = defaults
  const fusionModels =
    fusionModel === null || selectableModels.some((model) => model.id === fusionModel)
      ? selectableModels
      : [
          ...selectableModels,
          {
            id: fusionModel,
            name: lineupModelName(providerModels, fusionModel),
            providerName: 'Not available here',
          },
        ]

  function turnAutoFuseOn(autoFuse: boolean) {
    if (!autoFuse) return onChange({ autoFuse: false })
    onChange({ autoFuse: true, fusionModel: defaults.fusionModel ?? firstFusionModel })
  }

  return (
    <WagglePanel>
      <WaggleSettingRow
        title="Where attempts run"
        description={WORKSPACE_DESCRIPTION[defaults.workspace]}
      >
        <SegmentedRadioGroup
          label="Where attempts run"
          value={defaults.workspace}
          options={WORKSPACE_OPTIONS}
          pending={!loaded}
          onSelect={(workspace) => onChange({ workspace })}
        />
      </WaggleSettingRow>
      <WaggleSettingRow
        title="Fuse automatically"
        description="When every attempt has finished, a Fusion model combines them into a new session. Off: you choose what to fuse from the overview."
      >
        <ToggleSwitch
          label="Fuse automatically"
          checked={defaults.autoFuse}
          disabled={!loaded || (!defaults.autoFuse && firstFusionModel === null)}
          onCheckedChange={turnAutoFuseOn}
        />
      </WaggleSettingRow>
      {defaults.autoFuse ? (
        <WaggleSettingRow
          title="Fusion model"
          description="Reads every attempt and writes the combined result."
        >
          <Select
            aria-label="Fusion model"
            value={defaults.fusionModel ?? ''}
            onChange={(event) =>
              onChange({
                fusionModel:
                  fusionModels.find((model) => model.id === event.target.value)?.id ?? null,
              })
            }
            className="w-52"
          >
            <ModelOptions models={fusionModels} />
          </Select>
        </WaggleSettingRow>
      ) : null}
    </WagglePanel>
  )
}
