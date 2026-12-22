import {
  isInheritedWaggleModelBinding,
  WAGGLE_INHERIT_MODEL,
  type WaggleAgentSlot,
} from '@shared/types/waggle'
import { ModelSelector } from '@/features/providers/components'
import { AGENT_BG } from '@/features/waggle/lib'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Textarea } from '@/shared/ui/Textarea'
import { TextInput } from '@/shared/ui/TextInput'
import { useDockModels } from '../../hooks/useDockModels'
import { useSequentialEdits } from '../../hooks/useSequentialEdits'
import { modelDisplayName } from '../../lib/parallel-waggle-draft'
import { withAgent } from '../../lib/sequential-pair'
import { DockPopover } from './DockPopover'
import { DOCK_CHIP_CLASS, DOCK_WIDE_POPOVER_CLASS } from './dock-styles'

const INSTRUCTION_ROWS = 3
const SLOT_LABEL = ['A', 'B'] as const
const FIELD_LABEL_CLASS = 'mb-1 block text-xs text-text-secondary'

interface SequentialAgentChipProps {
  readonly index: 0 | 1
  readonly agent: WaggleAgentSlot
}

/** One agent of the Pair: a chip with its color, name and model, and a popover for model, name and instructions. */
export function SequentialAgentChip({ index, agent }: SequentialAgentChipProps) {
  const edit = useSequentialEdits()
  const { settings, providerModels } = useDockModels()
  const inherits = isInheritedWaggleModelBinding(agent.model)
  const slot = SLOT_LABEL[index]
  const modelName = inherits ? 'Session model' : modelDisplayName(providerModels, agent.model)
  return (
    <DockPopover
      ariaLabel={`Agent ${slot}`}
      className={DOCK_WIDE_POPOVER_CLASS}
      trigger={({ toggle }) => (
        <Button
          variant="unstyled"
          aria-label={`Agent ${slot}: ${agent.label}, ${modelName}`}
          title={`${agent.label}, ${modelName}`}
          className={DOCK_CHIP_CLASS}
          onClick={toggle}
        >
          <span
            aria-hidden="true"
            className={cn('size-2 shrink-0 rounded-full', AGENT_BG[agent.color])}
          />
          <span className="max-w-28 min-w-0 truncate">{agent.label}</span>
          {inherits ? null : (
            <span className="min-w-0 truncate text-text-tertiary @max-xl/waggle-band:hidden">
              {modelName}
            </span>
          )}
        </Button>
      )}
    >
      {() => (
        <div className="flex flex-col gap-2.5 p-1">
          <div>
            <label htmlFor={`sequential-agent-${slot}-name`} className={FIELD_LABEL_CLASS}>
              Name
            </label>
            <TextInput
              id={`sequential-agent-${slot}-name`}
              inputSize="sm"
              value={agent.label}
              onChange={(event) =>
                edit((pair) => withAgent(pair, index, { label: event.target.value }))
              }
            />
          </div>
          <div>
            <span className={FIELD_LABEL_CLASS}>Model</span>
            <ModelSelector
              value={inherits ? undefined : agent.model}
              onChange={(model) => edit((pair) => withAgent(pair, index, { model }))}
              settings={settings}
              providerModels={providerModels}
              className="w-full"
              inherit={{
                label: 'Session model',
                selected: inherits,
                onSelect: () =>
                  edit((pair) => withAgent(pair, index, { model: WAGGLE_INHERIT_MODEL })),
              }}
            />
          </div>
          <div>
            <label htmlFor={`sequential-agent-${slot}-instructions`} className={FIELD_LABEL_CLASS}>
              Instructions
            </label>
            <Textarea
              id={`sequential-agent-${slot}-instructions`}
              rows={INSTRUCTION_ROWS}
              value={agent.roleDescription}
              placeholder="What should this agent focus on?"
              onChange={(event) =>
                edit((pair) => withAgent(pair, index, { roleDescription: event.target.value }))
              }
            />
          </div>
        </div>
      )}
    </DockPopover>
  )
}
