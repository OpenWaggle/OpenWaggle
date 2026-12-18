import { matchBy } from '@diegogbrisa/ts-match'
import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import type { HivePendingRequest } from '@shared/types/hive-next-actor'

/** The preview line of a Needs you notification: what the parked request asks. */
export function interactionPreview(interaction: AgentLoopInteraction) {
  return matchBy(interaction, 'kind')
    .with('confirm', (confirm) => [confirm.title, confirm.message].filter(Boolean).join(': '))
    .with('select', 'input', 'editor', (prompt) => prompt.title)
    .with('custom', (custom) => custom.customType)
    .with('notify', (notify) => notify.message)
    .exhaustive()
}

/** The Needs you reason of a parked request. */
export function needsYouReason(request: HivePendingRequest) {
  return request === 'approval' ? ('awaiting-approval' as const) : ('awaiting-answer' as const)
}
