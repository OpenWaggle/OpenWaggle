import type {
  AgentLoopCustomInteraction,
  AgentLoopInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import type { ExtensionContributionRegistryView } from '@shared/types/extensions'
import { useState } from 'react'
import { AgentInteractionCard } from './AgentInteractionCard'
import { useChatDisplayText } from './ChatDisplayPathContext'

type SubmitInteractionResponse = (
  interaction: AgentLoopInteraction,
  response: AgentLoopInteractionResponse,
) => Promise<void>

function customInteractions(interactions: readonly AgentLoopInteraction[]) {
  return interactions.filter(
    (interaction): interaction is AgentLoopCustomInteraction => interaction.kind === 'custom',
  )
}

export function AgentCustomInteractionComposerFallback({
  interactions,
  extensionRegistry,
  extensionProjectPaths,
  onRespond,
}: {
  readonly interactions: readonly AgentLoopInteraction[]
  readonly extensionRegistry: ExtensionContributionRegistryView | null
  readonly extensionProjectPaths: readonly string[]
  readonly onRespond: SubmitInteractionResponse
}) {
  const custom = customInteractions(interactions)
  const [busyInteractionId, setBusyInteractionId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const displayError = useChatDisplayText(error ?? '')

  if (custom.length === 0) {
    return null
  }

  function submit(interaction: AgentLoopInteraction, response: AgentLoopInteractionResponse) {
    setError(null)
    setBusyInteractionId(interaction.interactionId)
    onRespond(interaction, response)
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        setBusyInteractionId(null)
      })
  }

  return (
    // A card in the dock, opened (`docked-card-reveal.ts`): a request or the queue beside it starts
    // at its top.
    <div className="mb-2 grid min-w-0 grid-cols-1 gap-2" data-docked-card-part="">
      {custom.map((interaction) => (
        <AgentInteractionCard
          key={interaction.interactionId}
          busy={busyInteractionId === interaction.interactionId}
          extensionProjectPaths={extensionProjectPaths}
          extensionRegistry={extensionRegistry}
          interaction={interaction}
          submit={submit}
        />
      ))}
      {displayError ? (
        <p className="text-xs leading-5 text-error wrap-anywhere">{displayError}</p>
      ) : null}
    </div>
  )
}
