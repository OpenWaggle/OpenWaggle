import { MIN_ATTEMPTS_PER_MODEL } from '@shared/constants/parallel-waggle'
import { THINKING_LEVEL_LABELS } from '@shared/constants/thinking-level-labels'
import type { ProviderInfo } from '@shared/types/llm'
import type { LineupModel } from '@shared/types/parallel-waggle'
import { DEFAULT_THINKING_LEVEL } from '@shared/types/settings'
import { ProviderModelIcon } from '@/features/providers/components'
import { attemptsLabel } from '@/shared/lib/attempts-label'
import { Button } from '@/shared/ui/Button'
import {
  modelDisplayName,
  modelProvider,
  type ParallelWaggleDraft,
} from '../../lib/parallel-waggle-draft'
import { DockPopover } from './DockPopover'
import { DOCK_MODEL_CHIP_CLASS, DOCK_POPOVER_CLASS } from './dock-styles'
import { ParallelModelSettings } from './ParallelModelSettings'

interface ParallelModelChipProps {
  readonly draft: ParallelWaggleDraft
  readonly index: number
  readonly entry: LineupModel
  readonly providerModels: readonly ProviderInfo[]
}

/**
 * One model of the Parallel Waggle: its name, and its thinking level when it is not the default,
 * and its Attempts when there is more than one. The name truncates to keep the band on one line.
 * Its popover sets the thinking level and the Attempts (1 to 4) and removes the model.
 */
export function ParallelModelChip({ draft, index, entry, providerModels }: ParallelModelChipProps) {
  const name = modelDisplayName(providerModels, entry.model)
  const description = `${name}, ${THINKING_LEVEL_LABELS[entry.thinkingLevel]}, ${attemptsLabel(entry.attempts)}`
  const showLevel = entry.thinkingLevel !== DEFAULT_THINKING_LEVEL && entry.thinkingLevel !== 'off'
  return (
    <DockPopover
      ariaLabel={`${name} settings`}
      className={DOCK_POPOVER_CLASS}
      trigger={({ toggle }) => (
        <Button
          variant="unstyled"
          aria-label={description}
          title={description}
          className={DOCK_MODEL_CHIP_CLASS}
          onClick={toggle}
        >
          <ProviderModelIcon
            provider={modelProvider(entry.model)}
            className="size-3.5 shrink-0 text-text-secondary"
          />
          <span className="min-w-0 truncate">{name}</span>
          {showLevel ? (
            <span className="shrink-0 text-text-tertiary">
              {THINKING_LEVEL_LABELS[entry.thinkingLevel]}
            </span>
          ) : null}
          {entry.attempts > MIN_ATTEMPTS_PER_MODEL ? (
            <span className="shrink-0 font-semibold text-accent">×{entry.attempts}</span>
          ) : null}
        </Button>
      )}
    >
      {(close) => (
        <ParallelModelSettings
          draft={draft}
          index={index}
          entry={entry}
          providerModels={providerModels}
          onRemoved={close}
        />
      )}
    </DockPopover>
  )
}
