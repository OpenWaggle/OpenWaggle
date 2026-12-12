import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { useRef } from 'react'
import { useChatSurfaceSize } from '@/shared/hooks/useChatSurfaceSize'
import { useDockedCardFold } from '@/shared/hooks/useDockedCardFold'
import { useDockedCardTopInView } from '@/shared/hooks/useDockedCardTopInView'
import { useDockedCardLayout } from '@/shared/ui/DockedCardActions'
import {
  type SubmitInteractionResponse,
  useResponseSubmission,
} from '../hooks/useResponseSubmission'
import {
  isAuthorizationRequest,
  isPromptInteraction,
  queuedRequestCount,
} from '../lib/agent-authorization-ribbon-model'
import { AgentAuthorizationRibbon } from './AgentAuthorizationRibbon'
import { AgentQuestionRibbon } from './AgentQuestionRibbon'
import { useChatDisplayText } from './ChatDisplayPathContext'
import { FoldedRequestLine, REQUEST_FOLD_LABELS, useFoldedRequestInView } from './FoldedRequestLine'
import { PoliteAnnouncer } from './PoliteAnnouncer'

function AgentAuthorizationRibbonContainer({
  interaction,
  projectName,
  queuedCount,
  onRespond,
}: {
  readonly interaction: Extract<AgentLoopInteraction, { readonly kind: 'confirm' }>
  readonly projectName: string | null
  readonly queuedCount: number
  readonly onRespond: SubmitInteractionResponse
}) {
  const response = useResponseSubmission(interaction, onRespond)
  const sectionRef = useRef<HTMLElement>(null)
  // A request arrives opened at every size, its line with Review only once the user hides it.
  const fold = useDockedCardFold(sectionRef, null, 'request', true)
  const layout = useDockedCardLayout(fold, REQUEST_FOLD_LABELS.authorization)
  const { narrow, short } = useChatSurfaceSize()
  // It starts at its top: in a short or roomy chat, as it arrives, where the dock scrolls; in a chat
  // narrow but not short, above an opened queue, which the dock would otherwise start at.
  useDockedCardTopInView(sectionRef, !fold.folded, interaction.interactionId, {
    startsWhen: narrow && !short ? 'openedBelow' : 'always',
  })
  useFoldedRequestInView(sectionRef, fold.folded, interaction.interactionId)
  if (!isAuthorizationRequest(interaction)) return null

  if (fold.folded) {
    return (
      <FoldedRequestLine
        ref={sectionRef}
        interaction={interaction}
        onExpand={fold.open}
        requester={interaction.scopeKey.requester}
      />
    )
  }
  return (
    <AgentAuthorizationRibbon
      ref={sectionRef}
      interaction={interaction}
      layout={layout}
      projectName={projectName}
      queuedCount={queuedCount}
      response={response}
    />
  )
}

/**
 * The request ribbon above the composer.
 *
 * Renders at most one request at a time, with a counter for the rest, and is deliberately additive:
 * it never alters the composer beneath it.
 */
export function AgentInteractionComposerPrompt({
  interactions,
  projectName = null,
  onRespond,
}: {
  readonly interactions: readonly AgentLoopInteraction[]
  readonly projectName?: string | null
  readonly onRespond: SubmitInteractionResponse
}) {
  const interaction = interactions.find(isPromptInteraction) ?? null
  const queuedCount = interaction === null ? 0 : queuedRequestCount(interactions)
  const announcement = useChatDisplayText(
    interaction === null ? '' : `Waiting for you. ${interaction.title}`,
  )

  // The announcer is rendered unconditionally, even with nothing to say. A live region only
  // announces content that changes *after* it is in the accessibility tree, so it cannot be mounted
  // alongside the ribbon it describes.
  return (
    <>
      <PoliteAnnouncer message={announcement || null} label="Agent request announcements" />
      {interaction === null ? null : isAuthorizationRequest(interaction) ? (
        <AgentAuthorizationRibbonContainer
          interaction={interaction}
          key={interaction.interactionId}
          onRespond={onRespond}
          projectName={projectName}
          queuedCount={queuedCount}
        />
      ) : (
        <AgentQuestionRibbon
          interaction={interaction}
          key={interaction.interactionId}
          onRespond={onRespond}
          queuedCount={queuedCount}
        />
      )}
    </>
  )
}
