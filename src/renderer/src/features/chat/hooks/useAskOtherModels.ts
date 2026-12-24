import type { SessionId, SessionNodeId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { SupportedModelId } from '@shared/types/llm'
import type { SessionDetail, SessionWorkspace } from '@shared/types/session'
import { useState } from 'react'
import { useSessionStore } from '@/features/sessions/state'
import { useHeldParallelWaggleSessions, useParallelWaggleGroups } from '@/features/parallel-waggle'
import { canAskOtherModels } from '../lib/can-ask-other-models'
import { findForkSourceNodeId } from '../lib/session-copy-sources'
import type { AskOtherModelsRequest } from '../model'
import { useChatStore } from '../state'

const SOURCE_NOT_LOADED =
  'The message is not available yet. Wait for the transcript to finish loading and try again.'
const EXCERPT_LENGTH = 240

interface AskRequest {
  readonly sessionId: SessionId
  readonly messageNodeId: SessionNodeId
  readonly excerpt: string
}

function excerptOf(messages: readonly UIMessage[], messageId: string) {
  const text = messages
    .find((message) => message.id === messageId)
    ?.parts.flatMap((part) => (part.type === 'text' ? [part.content] : []))
    .join('\n')
    .trim()
  return (text ?? '').slice(0, EXCERPT_LENGTH)
}

/**
 * Ask other models from a message of the open Session: the message's own action, and the picker
 * it opens. The action is offered only to a root Session that no Parallel Waggle member row holds; the Host
 * decides the rest and its refusal shows in the picker.
 */
export function useAskOtherModels(params: {
  readonly activeSessionId: SessionId | null
  readonly activeSession: SessionDetail | null
  readonly activeWorkspace: SessionWorkspace | null
  readonly messages: readonly UIMessage[]
  readonly model: SupportedModelId | undefined
  readonly showToast: (message: string) => void
}) {
  const { activeSessionId, activeSession, activeWorkspace, messages, model, showToast } = params
  const summary = useSessionStore((state) =>
    activeSessionId === null
      ? undefined
      : state.sessions.find((session) => session.id === activeSessionId),
  )
  const { groups } = useParallelWaggleGroups()
  const held = useHeldParallelWaggleSessions()
  const offered = canAskOtherModels(summary, groups, held)
  const [request, setRequest] = useState<AskRequest | null>(null)

  async function ask(messageId: string) {
    if (!activeSessionId) return
    const messageNodeId = await findForkSourceNodeId(
      { activeWorkspace, messages },
      activeSessionId,
      messageId,
    )
    // The message may have been resolved from the Host: do not open a picker for a Session left.
    if (useChatStore.getState().activeSessionId !== activeSessionId) return
    if (!messageNodeId) {
      showToast(SOURCE_NOT_LOADED)
      return
    }
    setRequest({
      sessionId: activeSessionId,
      messageNodeId,
      excerpt: excerptOf(messages, messageId),
    })
  }

  // A picker belongs to the Session it was opened on: leaving it closes the request, so coming back
  // does not show a picker the person has forgotten.
  if (request !== null && request.sessionId !== activeSessionId) setRequest(null)
  const open = request !== null && request.sessionId === activeSessionId ? request : null
  const dialog: AskOtherModelsRequest | null =
    open === null
      ? null
      : {
          ...open,
          projectPath: activeSession?.projectPath ?? null,
          sourceModel: activeSession?.executionModel ?? model ?? null,
          onClose: () => setRequest(null),
        }
  // Each is spread into the section it belongs to, and is empty while there is nothing to add.
  return {
    transcript: offered
      ? {
          onAskOtherModels: (messageId: string) => {
            void ask(messageId)
          },
        }
      : {},
    section: dialog === null ? {} : { askOtherModels: dialog },
  }
}
