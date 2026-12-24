import type { ProviderInfo } from '@shared/types/llm'
import type { Lineup } from '@shared/types/parallel-waggle'
import { Copy, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import type { useSelectableModels } from '@/features/providers/hooks'
import { attemptsLabel } from '@/shared/lib/attempts-label'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import { TextInput } from '@/shared/ui/TextInput'
import {
  lineupHasRoom,
  lineupIsTooSmall,
  lineupModelEntry,
  lineupModelThinkingLevels,
  totalAttempts,
  withModelAt,
  withoutModelAt,
} from '../../../lib/lineups'
import { LineupModelRows } from './LineupModelRows'
import { ModelOptions } from '@/features/providers/components'
import { WagglePanel } from './waggle-page-primitives'

interface LineupEditorProps {
  readonly lineup: Lineup
  readonly providerModels: ProviderInfo[]
  /** The models the picker offers this project, without Auto. */
  readonly selectableModels: ReturnType<typeof useSelectableModels>
  /** Marks the Lineup as the default, or takes the mark away. */
  readonly defaultControl: ReactNode
  /** `immediate` saves at once; text is saved after a pause. */
  readonly onEdit: (update: (lineup: Lineup) => Lineup, options?: { immediate: boolean }) => void
  readonly onDuplicate: () => void
  readonly onDelete: () => void
}

/**
 * The selected Lineup: an editable name, Duplicate and Delete, and a table of its models (model,
 * thinking level, Attempts, remove) with an "Add a model…" select. A model is in a Lineup once.
 */
export function LineupEditor({
  lineup,
  providerModels,
  selectableModels,
  defaultControl,
  onEdit,
  onDuplicate,
  onDelete,
}: LineupEditorProps) {
  const used = new Set<string>(lineup.models.map((entry) => entry.model))
  const addable = selectableModels.filter((model) => !used.has(model.id))
  const total = totalAttempts(lineup.models)

  function addModel(value: string) {
    const model = addable.find((candidate) => candidate.id === value)
    if (!model) return
    onEdit(
      (current) => ({
        ...current,
        models: [
          ...current.models,
          lineupModelEntry(model.id, lineupModelThinkingLevels(providerModels, model.id)),
        ],
      }),
      { immediate: true },
    )
  }

  return (
    <WagglePanel className="flex flex-col gap-5 p-5">
      <div className="flex items-start justify-between gap-4">
        <TextInput
          variant="transparent"
          aria-label="Lineup name"
          value={lineup.name}
          onChange={(event) => onEdit((current) => ({ ...current, name: event.target.value }))}
          className="-ml-2 h-8 min-w-0 flex-1 px-2 text-base font-semibold hover:border-border-light focus:bg-bg"
        />
        <div className="flex shrink-0 gap-1">
          {defaultControl}
          <Button variant="ghost" leftIcon={<Copy className="size-3.5" />} onClick={onDuplicate}>
            Duplicate
          </Button>
          <Button
            variant="ghost"
            leftIcon={<Trash2 className="size-3.5" />}
            onClick={onDelete}
            className="text-error-text hover:text-error-text"
          >
            Delete
          </Button>
        </div>
      </div>
      <WagglePanel fill="page" className="overflow-hidden">
        <LineupModelRows
          models={lineup.models}
          providerModels={providerModels}
          onChange={(index, patch) =>
            onEdit(
              (current) => ({ ...current, models: withModelAt(current.models, index, patch) }),
              { immediate: true },
            )
          }
          onRemove={(index) =>
            onEdit((current) => ({ ...current, models: withoutModelAt(current.models, index) }), {
              immediate: true,
            })
          }
        />
        <div className="flex items-center gap-2.5 border-t border-border px-5 py-3">
          <Select
            aria-label="Add a model"
            selectSize="sm"
            value=""
            disabled={addable.length === 0 || !lineupHasRoom(lineup.models)}
            onChange={(event) => addModel(event.target.value)}
            className="min-w-52"
          >
            <option value="">Add a model…</option>
            <ModelOptions models={addable} />
          </Select>
          <span className="ml-auto text-xs text-text-muted">
            {attemptsLabel(total)} per message
            {lineupIsTooSmall(lineup.models) ? '. Needs at least 2 to run.' : ''}
          </span>
        </div>
      </WagglePanel>
    </WagglePanel>
  )
}
