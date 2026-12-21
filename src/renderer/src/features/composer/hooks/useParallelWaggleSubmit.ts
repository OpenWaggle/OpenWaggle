import type { AgentSendPayload } from '@shared/types/agent'
import { markAttachmentsSubmitted } from '../state/composer-attachment-lifecycle'
import {
  captureCurrentComposerDraft,
  type ComposerDraftSnapshot,
  getSubmitBlock,
} from './composer-submission-support'
import { useParallelWaggleSend } from './useParallelWaggleSend'

interface UseParallelWaggleSubmitInput {
  readonly projectPath: string | null
  readonly onToast?: (message: string) => void
  readonly disabled: boolean
  readonly requiresText: boolean
  readonly selectedModel: string | undefined
  /** Clears the composer for a message that went. */
  readonly finish: (payload: AgentSendPayload, snapshot: ComposerDraftSnapshot) => void
}

/**
 * A Parallel Waggle sends to its own models and starts new Sessions, so it skips the Session send
 * path and its queue: the draft clears once the Host started the group, and a refusal leaves it as
 * it was. Resolves false (at once, or when the Host refused) for a message that did not go.
 */
export function useParallelWaggleSubmit({
  projectPath,
  onToast,
  disabled,
  requiresText,
  selectedModel,
  finish,
}: UseParallelWaggleSubmitInput) {
  const sendParallel = useParallelWaggleSend({
    projectPath,
    ...(onToast === undefined ? {} : { onToast }),
  })

  return function submitParallel(payload: AgentSendPayload) {
    const block = getSubmitBlock({
      payload,
      disabled,
      requiresText,
      selectedModel,
      modelOptional: true,
    })
    if (block) {
      if (block.type === 'toast') onToast?.(block.message)
      return false
    }
    const snapshot = captureCurrentComposerDraft()
    return sendParallel(payload).then((open) => {
      if (!open) return false
      markAttachmentsSubmitted(payload.attachments)
      finish(payload, snapshot)
      open()
      return true
    })
  }
}
