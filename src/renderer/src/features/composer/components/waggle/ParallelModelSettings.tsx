import { MAX_ATTEMPTS_PER_MODEL, MIN_ATTEMPTS_PER_MODEL } from '@shared/constants/parallel-waggle'
import { THINKING_LEVEL_LABELS } from '@shared/constants/thinking-level-labels'
import type { ProviderInfo } from '@shared/types/llm'
import type { LineupModel } from '@shared/types/parallel-waggle'
import type { ThinkingLevel } from '@shared/types/settings'
import { Button } from '@/shared/ui/Button'
import { NumberStepper } from '@/shared/ui/NumberStepper'
import { Select } from '@/shared/ui/Select'
import { useParallelWaggleEdits } from '../../hooks/useParallelWaggleEdits'
import {
  modelDisplayName,
  modelThinkingLevels,
  type ParallelWaggleDraft,
  withModelPatched,
  withModelRemoved,
} from '../../lib/parallel-waggle-draft'
import { maxAttemptsInDraft } from '../../lib/parallel-waggle-variants'
import { DOCK_FIELD_CLASS, DOCK_SEPARATOR_CLASS } from './dock-styles'

/** A select with one level has nothing to choose. */
const MIN_CHOICES = 2

/** The levels the model offers, plus a stored one it no longer lists. */
function thinkingOptions(levels: readonly ThinkingLevel[] | undefined, current: ThinkingLevel) {
  const offered = levels ?? [current]
  return offered.includes(current) ? offered : [...offered, current]
}

interface ParallelModelSettingsProps {
  readonly draft: ParallelWaggleDraft
  readonly index: number
  readonly entry: LineupModel
  readonly providerModels: readonly ProviderInfo[]
  /** Runs after the model is removed, so a popover can close. */
  readonly onRemoved: () => void
}

/** What one model of the Parallel Waggle can change: thinking level, Attempts (1 to 4), removal. */
export function ParallelModelSettings({
  draft,
  index,
  entry,
  providerModels,
  onRemoved,
}: ParallelModelSettingsProps) {
  const edit = useParallelWaggleEdits()
  const name = modelDisplayName(providerModels, entry.model)
  const levels = thinkingOptions(
    modelThinkingLevels(providerModels, entry.model),
    entry.thinkingLevel,
  )
  return (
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
          onRemoved()
        }}
      >
        Remove {name}
      </Button>
    </>
  )
}
