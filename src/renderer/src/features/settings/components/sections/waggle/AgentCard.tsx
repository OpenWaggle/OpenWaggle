import type { Settings } from '@shared/types/settings'
import type { ProviderInfo } from '@shared/types/llm'
import {
  isInheritedWaggleModelBinding,
  WAGGLE_AGENT_COLORS,
  WAGGLE_INHERIT_MODEL,
  type WaggleAgentSlot,
} from '@shared/types/waggle'
import { ModelSelector } from '@/features/providers/components'
import { AGENT_BG, AGENT_BORDER_TOP } from '@/features/waggle/lib'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Textarea } from '@/shared/ui/Textarea'
import { TextInput } from '@/shared/ui/TextInput'
import { WaggleFieldLabel } from './waggle-page-primitives'

const INSTRUCTION_ROWS = 4
const READ_ONLY_REASON = "Built-in pairs can't be changed. Duplicate it to pick another model."

interface AgentCardProps {
  readonly index: 0 | 1
  readonly agent: WaggleAgentSlot
  readonly readOnly: boolean
  readonly settings: Settings
  readonly providerModels: ProviderInfo[]
  /** Text is saved after a pause; a color or model, at once. */
  readonly onChange: (patch: Partial<WaggleAgentSlot>, options?: { immediate: boolean }) => void
}

const ORDER_LABEL = ['Speaks first', 'Replies'] as const
const SLOT_LABEL = ['A', 'B'] as const

/** One agent of the selected Pair: name, color, model ("Session model" inherits) and instructions. */
export function AgentCard({
  index,
  agent,
  readOnly,
  settings,
  providerModels,
  onChange,
}: AgentCardProps) {
  const inherits = isInheritedWaggleModelBinding(agent.model)
  const slot = SLOT_LABEL[index]
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-3.5 rounded-xl border border-t-2 border-border-light bg-bg p-4',
        AGENT_BORDER_TOP[agent.color],
      )}
    >
      <div className="flex items-center gap-2.5">
        <span className={cn('size-2.5 shrink-0 rounded-full', AGENT_BG[agent.color])} />
        <h4 className="min-w-0 truncate text-sm font-semibold text-text-primary">{agent.label}</h4>
        <span className="ml-auto shrink-0 text-xs text-text-muted">{ORDER_LABEL[index]}</span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
        <div>
          <WaggleFieldLabel htmlFor={`agent-${slot}-name`}>Name</WaggleFieldLabel>
          <TextInput
            id={`agent-${slot}-name`}
            inputSize="sm"
            value={agent.label}
            disabled={readOnly}
            onChange={(event) => onChange({ label: event.target.value })}
            className="border-border-light disabled:cursor-default"
          />
        </div>
        <fieldset className="m-0 flex h-8 items-center gap-2 border-0 p-0">
          <legend className="sr-only">{`Agent ${slot} color`}</legend>
          {WAGGLE_AGENT_COLORS.map((color) => (
            <Button
              variant="unstyled"
              key={color}
              aria-label={`Agent ${slot} color: ${color}`}
              aria-pressed={agent.color === color}
              disabled={readOnly}
              onClick={() => onChange({ color }, { immediate: true })}
              className={cn(
                'size-4 rounded-full transition-opacity disabled:cursor-default disabled:opacity-100',
                AGENT_BG[color],
                agent.color === color
                  ? 'ring-2 ring-text-secondary ring-offset-2 ring-offset-bg'
                  : 'opacity-55 hover:opacity-80',
              )}
            />
          ))}
        </fieldset>
      </div>
      <div>
        <span className="mb-1.5 block text-xs font-medium text-text-secondary">Model</span>
        <ModelSelector
          value={inherits ? undefined : agent.model}
          onChange={(model) => onChange({ model }, { immediate: true })}
          settings={settings}
          providerModels={providerModels}
          disabled={readOnly}
          {...(readOnly ? { title: READ_ONLY_REASON } : {})}
          inherit={{
            label: 'Session model',
            selected: inherits,
            onSelect: () => onChange({ model: WAGGLE_INHERIT_MODEL }, { immediate: true }),
          }}
        />
      </div>
      <div>
        <WaggleFieldLabel htmlFor={`agent-${slot}-instructions`}>Instructions</WaggleFieldLabel>
        <Textarea
          id={`agent-${slot}-instructions`}
          rows={INSTRUCTION_ROWS}
          value={agent.roleDescription}
          disabled={readOnly}
          placeholder="What should this agent focus on?"
          onChange={(event) => onChange({ roleDescription: event.target.value })}
          className="border-border-light text-text-primary disabled:cursor-default disabled:bg-transparent"
        />
      </div>
    </div>
  )
}
