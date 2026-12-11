import type { AgentLoopEditorInteraction } from '@shared/types/agent-loop-interaction'
import { Button } from '@/shared/ui/Button'
import { Textarea } from '@/shared/ui/Textarea'
import type { DockedCardLayout } from '@/shared/ui/DockedCardActions'
import type { HeldAnswer } from '../hooks/useHeldAnswer'
import type { AgentInteractionSubmit } from './agent-interaction-control-types'
import { InteractionControlsLayout } from './InteractionControlsLayout'
import { useChatDisplayText } from './ChatDisplayPathContext'

export function AgentInteractionEditorControls({
  interaction,
  busy,
  submit,
  answer,
  layout,
}: {
  readonly interaction: AgentLoopEditorInteraction
  readonly busy: boolean
  readonly submit: AgentInteractionSubmit
  readonly answer: HeldAnswer
  readonly layout?: DockedCardLayout
}) {
  const displayTitle = useChatDisplayText(interaction.title)
  const originalPrefill = interaction.prefill ?? ''
  const displayPrefill = useChatDisplayText(originalPrefill)
  const value = answer.value ?? displayPrefill
  return (
    <InteractionControlsLayout
      actions={
        <>
          <Button
            aria-label={`Submit ${displayTitle}`}
            disabled={busy}
            onClick={() =>
              submit({
                kind: 'editor',
                value: value === displayPrefill ? originalPrefill : value,
              })
            }
            variant="accent"
          >
            Submit
          </Button>
          <Button
            aria-label={`Cancel ${displayTitle}`}
            disabled={busy}
            onClick={() => submit({ kind: 'editor', value: null })}
          >
            Cancel
          </Button>
        </>
      }
      field={
        <Textarea
          aria-label={displayTitle}
          disabled={busy}
          value={value}
          resize="vertical"
          onChange={(event) => answer.set(event.currentTarget.value)}
        />
      }
      {...(layout === undefined ? {} : { layout })}
    />
  )
}
