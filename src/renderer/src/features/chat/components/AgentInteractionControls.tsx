import { matchBy } from '@diegogbrisa/ts-match'
import type {
  AgentLoopInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import type { DockedCardLayout } from '@/shared/ui/DockedCardActions'
import type { HeldAnswer } from '../hooks/useHeldAnswer'
import { AgentInteractionConfirmControls } from './AgentInteractionConfirmControls'
import { AgentInteractionEditorControls } from './AgentInteractionEditorControls'
import { AgentInteractionInputControls } from './AgentInteractionInputControls'
import { AgentInteractionSelectControls } from './AgentInteractionSelectControls'

/**
 * A question's controls; `layout` places them in a docked card (`InteractionControlsLayout`).
 * `answer` is held by the card, so it outlives the field.
 */
export function AgentInteractionControls({
  interaction,
  busy,
  submit,
  answer,
  layout,
}: {
  readonly interaction: AgentLoopInteraction
  readonly busy: boolean
  readonly submit: (response: AgentLoopInteractionResponse) => void
  readonly answer: HeldAnswer
  readonly layout?: DockedCardLayout
}) {
  const shared = { busy, submit, ...(layout === undefined ? {} : { layout }) }
  return matchBy(interaction, 'kind')
    .with('confirm', () => <AgentInteractionConfirmControls {...shared} />)
    .with('select', (value) => (
      <AgentInteractionSelectControls answer={answer} interaction={value} {...shared} />
    ))
    .with('input', (value) => (
      <AgentInteractionInputControls answer={answer} interaction={value} {...shared} />
    ))
    .with('editor', (value) => (
      <AgentInteractionEditorControls answer={answer} interaction={value} {...shared} />
    ))
    .with('notify', 'custom', () => null)
    .exhaustive()
}
