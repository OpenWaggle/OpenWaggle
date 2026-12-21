import { MIN_ATTEMPTS_PER_MODEL } from '@shared/constants/parallel-waggle'
import { SupportedModelId } from '@shared/types/brand'
import { THINKING_LEVELS, type ThinkingLevel } from '@shared/types/settings'
import type { LineupModel } from '@shared/types/parallel-waggle'
import { Plus } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { Select } from '@/shared/ui/Select'
import { useFusionModels } from '../hooks/useFusionModels'
import { modelThinkingLevels, thinkingLevelFor } from '../lib/parallel-waggle-groups'
import { ModelOptions } from '@/features/providers/components'

function AddModelForm({
  onAdd,
  onClose,
}: {
  /** Resolves true when the Host added it; the page shows a refusal itself. */
  readonly onAdd: (selection: LineupModel) => Promise<boolean>
  readonly onClose: () => void
}) {
  const { models, providerModels } = useFusionModels()
  const fieldId = useId()
  const [chosen, setChosen] = useState<SupportedModelId | null>(null)
  const [thinking, setThinking] = useState<ThinkingLevel | null>(null)
  const [pending, setPending] = useState(false)
  const model = chosen ?? models[0]?.id ?? null
  const levels = model === null ? undefined : modelThinkingLevels(providerModels, model)
  const thinkingLevel = thinkingLevelFor(levels, thinking ?? undefined)
  const offered = levels && levels.length > 0 ? levels : THINKING_LEVELS

  async function add() {
    if (model === null || pending) return
    setPending(true)
    try {
      const added = await onAdd({ model, thinkingLevel, attempts: MIN_ATTEMPTS_PER_MODEL })
      if (added) onClose()
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex w-64 flex-col gap-2.5 p-3">
      <div className="flex flex-col gap-1 text-xs text-text-secondary">
        <label htmlFor={`${fieldId}-model`}>Model</label>
        <Select
          id={`${fieldId}-model`}
          selectSize="xs"
          value={model ?? ''}
          onChange={(event) => setChosen(SupportedModelId(event.target.value))}
        >
          <ModelOptions models={models} />
        </Select>
      </div>
      <div className="flex flex-col gap-1 text-xs text-text-secondary">
        <label htmlFor={`${fieldId}-thinking`}>Thinking</label>
        <Select
          id={`${fieldId}-thinking`}
          selectSize="xs"
          value={thinkingLevel}
          onChange={(event) => {
            const next = THINKING_LEVELS.find((level) => level === event.target.value)
            if (next !== undefined) setThinking(next)
          }}
        >
          {offered.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </Select>
      </div>
      <Button
        variant="primary"
        size="sm"
        disabled={model === null || pending}
        onClick={() => void add()}
      >
        Add attempt
      </Button>
    </div>
  )
}

/** "Add model": one more Attempt of the group, with the group's prompt (`add-attempt`). */
export function AddModelPopover({
  disabled,
  onAdd,
}: {
  readonly disabled: boolean
  /** Resolves true when the Host added it; the page shows a refusal itself. */
  readonly onAdd: (selection: LineupModel) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="dialog"
      ariaLabel="Add model"
      trigger={({ toggle }) => (
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled}
          leftIcon={<Plus aria-hidden="true" className="size-3.5" />}
          onClick={toggle}
        >
          Add model
        </Button>
      )}
    >
      <AddModelForm onAdd={onAdd} onClose={() => setOpen(false)} />
    </Popover>
  )
}
