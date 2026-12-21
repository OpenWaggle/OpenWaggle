import { MAX_ATTEMPTS_PER_MODEL, MIN_ATTEMPTS_PER_MODEL } from '@shared/constants/parallel-waggle'
import { THINKING_LEVEL_LABELS } from '@shared/constants/thinking-level-labels'
import type { ProviderInfo } from '@shared/types/llm'
import type { LineupModel } from '@shared/types/parallel-waggle'
import type { ThinkingLevel } from '@shared/types/settings'
import { ProviderModelIcon } from '@/features/providers/components'
import { attemptsLabel } from '@/shared/lib/attempts-label'
import { Button } from '@/shared/ui/Button'
import { NumberStepper } from '@/shared/ui/NumberStepper'
import { Select } from '@/shared/ui/Select'
import { useParallelWaggleEdits } from '../../hooks/useParallelWaggleEdits'
import {
  modelDisplayName,
  modelProvider,
  modelThinkingLevels,
  type ParallelWaggleDraft,
  withModelPatched,
  withModelRemoved,
} from '../../lib/parallel-waggle-draft'
import { maxAttemptsInDraft } from '../../lib/parallel-waggle-variants'
import { DockPopover } from './DockPopover'
import {
  DOCK_CHIP_CLASS,
  DOCK_FIELD_CLASS,
  DOCK_POPOVER_CLASS,
  DOCK_SEPARATOR_CLASS,
} from './dock-styles'

/** A select with one level has nothing to choose. */
const MIN_CHOICES = 2

/** The levels the model offers, plus a stored one it no longer lists. */
function thinkingOptions(levels: readonly ThinkingLevel[] | undefined, current: ThinkingLevel) {
  const offered = levels ?? [current]
  return offered.includes(current) ? offered : [...offered, current]
}

interface ParallelModelChipProps {
  readonly draft: ParallelWaggleDraft
  readonly index: number
  readonly entry: LineupModel
  readonly providerModels: readonly ProviderInfo[]
}

/**
 * One model of the Parallel Waggle: its name, thinking level and number of Attempts, with a
 * popover that sets the thinking level and the Attempts (1 to 4) and removes the model.
 */
export function ParallelModelChip({ draft, index, entry, providerModels }: ParallelModelChipProps) {
  const edit = useParallelWaggleEdits()
  const name = modelDisplayName(providerModels, entry.model)
  const levels = thinkingOptions(
    modelThinkingLevels(providerModels, entry.model),
    entry.thinkingLevel,
  )
  return (
    <DockPopover
      ariaLabel={`${name} settings`}
      className={DOCK_POPOVER_CLASS}
      trigger={({ toggle }) => (
        <Button
          variant="unstyled"
          aria-label={`${name}, ${THINKING_LEVEL_LABELS[entry.thinkingLevel]}, ${attemptsLabel(entry.attempts)}`}
          className={DOCK_CHIP_CLASS}
          onClick={toggle}
        >
          <ProviderModelIcon
            provider={modelProvider(entry.model)}
            className="size-3.5 shrink-0 text-text-secondary"
          />
          <span className="min-w-0 truncate">{name}</span>
          <span className="shrink-0 text-text-tertiary">
            {THINKING_LEVEL_LABELS[entry.thinkingLevel]}
          </span>
          {entry.attempts > MIN_ATTEMPTS_PER_MODEL ? (
            <span className="shrink-0 font-semibold text-accent">×{entry.attempts}</span>
          ) : null}
        </Button>
      )}
    >
      {(close) => (
        <>
          <div className={DOCK_FIELD_CLASS}>
            <label htmlFor={`parallel-thinking-${String(index)}`} className="text-text-secondary">
              Thinking
            </label>
            <Select
              id={`parallel-thinking-${String(index)}`}
              selectSize="xs"
              value={entry.thinkingLevel}
              disabled={levels.length < MIN_CHOICES}
              onChange={(event) => {
                const thinkingLevel = levels.find((level) => level === event.target.value)
                if (thinkingLevel) {
                  edit((current) => withModelPatched(current, index, { thinkingLevel }))
                }
              }}
            >
              {levels.map((level) => (
                <option key={level} value={level}>
                  {THINKING_LEVEL_LABELS[level]}
                </option>
              ))}
            </Select>
          </div>
          <div className={DOCK_FIELD_CLASS}>
            <span className="text-text-secondary">Attempts</span>
            <NumberStepper
              label={`Attempts for ${name}`}
              value={entry.attempts}
              minimum={MIN_ATTEMPTS_PER_MODEL}
              maximum={Math.min(MAX_ATTEMPTS_PER_MODEL, maxAttemptsInDraft(draft, index))}
              onValueChange={(attempts) =>
                edit((current) => withModelPatched(current, index, { attempts }))
              }
            />
          </div>
          <div className={DOCK_SEPARATOR_CLASS} />
          <Button
            variant="unstyled"
            className="flex h-8 w-full items-center rounded-lg px-2.5 text-left text-xs text-error-text transition-colors hover:bg-bg-hover"
            onClick={() => {
              edit((current) => withModelRemoved(current, index))
              close()
            }}
          >
            Remove {name}
          </Button>
        </>
      )}
    </DockPopover>
  )
}
