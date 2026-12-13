import type { AgentLoopInputInteraction } from '@shared/types/agent-loop-interaction'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import type { DockedCardLayout } from '@/shared/ui/DockedCardActions'
import type { HeldAnswer } from '../hooks/useHeldAnswer'
import type { AgentInteractionSubmit } from './agent-interaction-control-types'
import { InteractionControlsLayout } from './InteractionControlsLayout'
import { useChatDisplayText } from './ChatDisplayPathContext'

export function AgentInteractionInputControls({
  interaction,
  busy,
  submit,
  answer,
  layout,
}: {
  readonly interaction: AgentLoopInputInteraction
  readonly busy: boolean
  readonly submit: AgentInteractionSubmit
  readonly answer: HeldAnswer
  readonly layout?: DockedCardLayout
}) {
  const displayTitle = useChatDisplayText(interaction.title)
  const displayPlaceholder = useChatDisplayText(interaction.placeholder ?? '')
  const value = answer.value ?? ''
  return (
    <InteractionControlsLayout
      actions={
        <>
          <Button
            aria-label={`Submit ${displayTitle}`}
            disabled={busy}
            onClick={() => submit({ kind: 'input', value })}
            variant="accent"
          >
            Submit
          </Button>
          <Button
            aria-label={`Cancel ${displayTitle}`}
            disabled={busy}
            onClick={() => submit({ kind: 'input', value: null })}
          >
            Cancel
          </Button>
        </>
      }
      field={
        <TextInput
          aria-label={displayTitle}
          disabled={busy}
          placeholder={displayPlaceholder}
          value={value}
          onChange={(event) => answer.set(event.currentTarget.value)}
        />
      }
      {...(layout === undefined ? {} : { layout })}
    />
  )
}
