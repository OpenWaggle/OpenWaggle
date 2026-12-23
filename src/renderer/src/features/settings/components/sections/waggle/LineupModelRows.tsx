import type { ProviderInfo } from '@shared/types/llm'
import type { LineupModel } from '@shared/types/parallel-waggle'
import { THINKING_LEVEL_LABELS } from '@shared/constants/thinking-level-labels'
import { MIN_ATTEMPTS_PER_MODEL } from '@shared/constants/parallel-waggle'
import type { ThinkingLevel } from '@shared/types/settings'
import { X } from 'lucide-react'
import { ProviderModelIcon } from '@/features/providers/components'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { NumberStepper } from '@/shared/ui/NumberStepper'
import { Select } from '@/shared/ui/Select'
import {
  lineupModelName,
  lineupModelProvider,
  lineupModelThinkingLevels,
  maxAttemptsFor,
} from '../../../lib/lineups'

/** A select with one level has nothing to choose. */
const MIN_CHOICES = 2
const ROW_GRID = 'grid grid-cols-[minmax(0,1fr)_auto_auto_1.75rem] items-center gap-4 px-5'

/** The levels a model's Thinking select offers: its own, and a stored one it no longer lists. */
function thinkingOptions(levels: readonly ThinkingLevel[] | undefined, current: ThinkingLevel) {
  const offered = levels ?? [current]
  return offered.includes(current) ? offered : [...offered, current]
}

export function LineupModelRows({
  models,
  providerModels,
  onChange,
  onRemove,
}: {
  readonly models: readonly LineupModel[]
  readonly providerModels: readonly ProviderInfo[]
  readonly onChange: (index: number, patch: Partial<LineupModel>) => void
  readonly onRemove: (index: number) => void
}) {
  return (
    <>
      <div className={cn(ROW_GRID, 'pt-3.5 pb-1.5 text-xs text-text-muted')}>
        <span>Model</span>
        <span>Thinking</span>
        <span>Attempts</span>
        <span />
      </div>
      {models.map((entry, index) => {
        const name = lineupModelName(providerModels, entry.model)
        const levels = thinkingOptions(
          lineupModelThinkingLevels(providerModels, entry.model),
          entry.thinkingLevel,
        )
        return (
          <div key={entry.model} className={cn(ROW_GRID, 'border-t border-border py-3')}>
            <span className="flex min-w-0 items-center gap-2.5 text-sm text-text-primary">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border-light bg-bg-secondary text-text-secondary">
                <ProviderModelIcon
                  provider={lineupModelProvider(entry.model)}
                  className="size-3.5"
                />
              </span>
              <span className="truncate">{name}</span>
            </span>
            <Select
              aria-label={`Thinking for ${name}`}
              selectSize="xs"
              value={entry.thinkingLevel}
              disabled={levels.length < MIN_CHOICES}
              onChange={(event) =>
                onChange(index, {
                  thinkingLevel:
                    levels.find((level) => level === event.target.value) ?? entry.thinkingLevel,
                })
              }
            >
              {levels.map((level) => (
                <option key={level} value={level}>
                  {THINKING_LEVEL_LABELS[level]}
                </option>
              ))}
            </Select>
            <NumberStepper
              label={`Attempts for ${name}`}
              value={entry.attempts}
              minimum={MIN_ATTEMPTS_PER_MODEL}
              maximum={maxAttemptsFor(models, index)}
              onValueChange={(attempts) => onChange(index, { attempts })}
            />
            <Button
              variant="ghost"
              size="icon-md"
              aria-label={`Remove ${name}`}
              disabled={models.length <= 1}
              onClick={() => onRemove(index)}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        )
      })}
    </>
  )
}
