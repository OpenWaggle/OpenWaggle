import type { AgentSendPayload } from '@shared/types/agent'
import { markAttachmentsSubmitted } from '../state/composer-attachment-lifecycle'
import {
  captureCurrentComposerDraft,
  type ComposerDraftSnapshot,
  getSubmitBlock,
} from './composer-submission-support'
import { useParallelWaggleSend } from './useParallelWaggleSend'

const pendingParallelSubmissions = new Map<string, Promise<boolean>>()

interface UseParallelWaggleSubmitInput {
  readonly projectPath: string | null
  readonly onToast?: (message: string) => void
  /** Opens a started group's Overview; the Composer's parent supplies it from under the Router. */
  readonly openGroup: ((groupId: string) => void) | undefined
  readonly disabled: boolean
  readonly requiresText: boolean
  readonly selectedModel: string | undefined
  /** Clears the composer for a message that went. */
  readonly finish: (payload: AgentSendPayload, snapshot: ComposerDraftSnapshot) => void
}

/**
 * A Parallel Waggle sends to its own models and starts new Sessions, so it skips the Session send
 * path and its queue: the draft clears once the Host started the group, and a refusal leaves it as
 * it was. While a submission is in flight for the current draft context, a second Enter/Send
 * reuses that promise instead of launching a duplicate group.
 */
export function useParallelWaggleSubmit({
  projectPath,
  onToast,
  openGroup,
  disabled,
  requiresText,
  selectedModel,
  finish,
}: UseParallelWaggleSubmitInput) {
  const sendParallel = useParallelWaggleSend({
    projectPath,
    ...(onToast === undefined ? {} : { onToast }),
    openGroup,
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
    const contextKey = snapshot.activeDraftContextKey ?? ''
    const inFlight = pendingParallelSubmissions.get(contextKey)
    if (inFlight) return inFlight

    const idempotencyKey = crypto.randomUUID()
    const submission = sendParallel(payload, idempotencyKey)
      .then((open) => {
        if (!open) return false
        markAttachmentsSubmitted(payload.attachments)
        finish(payload, snapshot)
        open()
        return true
      })
      .finally(() => {
        if (pendingParallelSubmissions.get(contextKey) === submission) {
          pendingParallelSubmissions.delete(contextKey)
        }
      })
    pendingParallelSubmissions.set(contextKey, submission)
    return submission
  }
}
