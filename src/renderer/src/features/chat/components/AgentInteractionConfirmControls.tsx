import type { DockedCardLayout } from '@/shared/ui/DockedCardActions'
import { Button } from '@/shared/ui/Button'
import type { AgentInteractionSubmit } from './agent-interaction-control-types'
import { InteractionControlsLayout } from './InteractionControlsLayout'

export function AgentInteractionConfirmControls({
  busy,
  submit,
  layout,
}: {
  readonly busy: boolean
  readonly submit: AgentInteractionSubmit
  readonly layout?: DockedCardLayout
}) {
  return (
    <InteractionControlsLayout
      actions={
        <>
          <Button
            disabled={busy}
            variant="accent"
            onClick={() => submit({ kind: 'confirm', accepted: true })}
          >
            Approve
          </Button>
          <Button disabled={busy} onClick={() => submit({ kind: 'confirm', accepted: false })}>
            Decline
          </Button>
        </>
      }
      field={null}
      {...(layout === undefined ? {} : { layout })}
    />
  )
}
