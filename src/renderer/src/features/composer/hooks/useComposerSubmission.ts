import type { AgentSendPayload, PreparedAttachment } from '@shared/types/agent'
import { SupportedModelId } from '@shared/types/brand'
import type { LexicalEditor } from 'lexical'
import type { RefObject } from 'react'
import { catalogModel, useProviderStore } from '@/features/providers/state'
import { GUI_COMMAND_REQUIRES_IDLE_MESSAGE, isGuiOnlyComposerCommand } from '../commands'
import {
  linkMentionedChangeRequests,
  mentionedChangeRequestUrls,
} from '../lib/change-request-mention-links'
import { clearEditor } from '../lib/lexical-utils'
import { consumeSendResult, logExpectedSendRefusal, logShownSendFailure } from '../lib/send-result'
import { trackComposerSubmission } from '../state/composer-activity-store'
import {
  discardPreparedAttachments,
  markAttachmentsSubmitted,
  unmarkAttachmentsSubmitted,
} from '../state/composer-attachment-lifecycle'
import { useComposerStore } from '../state/composer-store'
import {
  attachmentLimitMessage,
  type ComposerDraftSnapshot,
  callAsPromise,
  canSend,
  captureCurrentComposerDraft,
  clearInactiveComposerDraft,
  getSubmitBlock,
  isCurrentComposerDraft,
  queuedSubmissionKey,
  waggleInvocation,
} from './composer-submission-support'
import { totalGroupAttempts } from '../lib/parallel-waggle-variants'
import { restoreFailedSendDraft } from './composer-draft-restore'
import { useComposerModel } from './useComposerModel'
import { useParallelWaggleSubmit } from './useParallelWaggleSubmit'

const pendingQueuedSubmissions = new Map<string, Promise<boolean>>()

/** Read before the editor clears: the `#` chips the sent text still holds. */
function sentMentions(text: string, editorRef: RefObject<LexicalEditor | null>) {
  const editor = useComposerStore.getState().lexicalEditor ?? editorRef.current
  return mentionedChangeRequestUrls(editor).filter((url) => text.includes(url))
}

interface UseComposerSubmissionInput {
  readonly onSend: (payload: AgentSendPayload) => Promise<void> | void | false
  readonly onSendInBackground?: (payload: AgentSendPayload) => Promise<void> | void | false
  readonly onEnqueue: (
    payload: AgentSendPayload,
  ) => Promise<boolean | undefined> | boolean | undefined
  readonly onSendFailure?: (cause: unknown) => SendFailureDisposition
  readonly isLoading: boolean
  readonly disabled?: boolean
  readonly requiresText: boolean
  readonly clearOnSubmit: boolean
  readonly recordHistory: boolean
  readonly allowEnqueue: boolean
  /**
   * Queue an explicit Waggle even when idle: the queue waits on a Follow-up edit, and starting the
   * Waggle now would overtake the held message.
   */
  readonly enqueueWaggle?: boolean
  readonly onToast?: (message: string) => void
  /** Opens a started Parallel Waggle's Overview. Navigation stays out of this hook (no Router). */
  readonly openParallelWaggleGroup: ((groupId: string) => void) | undefined
  readonly editorRef: RefObject<LexicalEditor | null>
  readonly projectPath: string | null
  readonly attachments: readonly PreparedAttachment[]
  readonly hasPreparingTextAttachment: boolean
}

/**
 * What becomes of the draft of a send that failed. `notice`: what a toast tells the user. The
 * failure is logged as a warning, being expected, as a refusal the Host explained; `unexpected`
 * logs it as an error, for a call that failed where the user is not otherwise told.
 */
export type SendFailureDisposition =
  | {
      readonly kind: 'restore'
      readonly contextKey?: string | null
      readonly notice?: string
      readonly unexpected?: boolean
    }
  | { readonly kind: 'discard' | 'retain' }

type DispatchResult =
  | { readonly type: 'blocked' }
  | { readonly type: 'sent'; readonly completion?: Promise<void> }
  | { readonly type: 'queued'; readonly completion: Promise<boolean | undefined> }

export function useComposerSubmission({
  onSend,
  onSendInBackground,
  onEnqueue,
  onSendFailure,
  isLoading,
  disabled = false,
  requiresText,
  clearOnSubmit,
  recordHistory,
  allowEnqueue,
  enqueueWaggle = false,
  onToast,
  openParallelWaggleGroup,
  editorRef,
  projectPath,
  attachments,
  hasPreparingTextAttachment,
}: UseComposerSubmissionInput) {
  const input = useComposerStore((s) => s.input)
  const selectedWagglePreset = useComposerStore((s) => s.selectedWagglePreset)
  const parallelAttempts = useComposerStore((s) =>
    s.parallelWaggle ? totalGroupAttempts(s.parallelWaggle) : null,
  )
  const reset = useComposerStore((s) => s.reset)
  const pushHistory = useComposerStore((s) => s.pushHistory)
  const selectedModel = useComposerModel().model
  const providerModels = useProviderStore((state) => state.providerModels)
  const selectedModelCapabilities = selectedModel
    ? catalogModel(providerModels, SupportedModelId(selectedModel))
    : undefined
  const submitParallel = useParallelWaggleSubmit({
    projectPath,
    ...(onToast === undefined ? {} : { onToast }),
    openGroup: openParallelWaggleGroup,
    disabled,
    requiresText,
    selectedModel,
    finish: finishSuccessfulSubmission,
  })

  function clearComposerInput(snapshot?: ComposerDraftSnapshot) {
    if (snapshot && !isCurrentComposerDraft(snapshot)) {
      clearInactiveComposerDraft(snapshot)
      return
    }
    reset()
    const activeEditor = useComposerStore.getState().lexicalEditor ?? editorRef.current
    if (activeEditor) {
      clearEditor(activeEditor)
    }
  }

  function dispatchPayload(
    payload: AgentSendPayload,
    sendFn: (payload: AgentSendPayload) => Promise<void> | void | false,
  ) {
    const block = getSubmitBlock({
      payload,
      disabled,
      requiresText,
      selectedModel,
      ...(selectedModelCapabilities === undefined ? {} : { selectedModelCapabilities }),
    })
    if (block) {
      if (block.type === 'toast') onToast?.(block.message)
      return { type: 'blocked' } satisfies DispatchResult
    }
    if (allowEnqueue && (isLoading || (enqueueWaggle && payload.waggle !== undefined))) {
      if (isGuiOnlyComposerCommand(payload.text)) {
        onToast?.(GUI_COMMAND_REQUIRES_IDLE_MESSAGE)
        return { type: 'blocked' } satisfies DispatchResult
      }
      const completion = callAsPromise(() => onEnqueue(payload))
      consumeSendResult(completion)
      return { type: 'queued', completion } satisfies DispatchResult
    }
    const result = sendFn(payload)
    if (result === false) return { type: 'blocked' } satisfies DispatchResult
    return {
      type: 'sent',
      ...(result instanceof Promise ? { completion: result } : {}),
    } satisfies DispatchResult
  }

  function submitPayload(
    payload: AgentSendPayload,
    sendFn: (payload: AgentSendPayload) => Promise<void> | void | false = onSend,
  ) {
    if (useComposerStore.getState().parallelWaggle) {
      const mentions = sentMentions(payload.text, editorRef)
      const started = submitParallel(payload)
      if (started !== false) linkMentionedChangeRequests(mentions, started, { shownOnly: true })
      return started
    }
    const draftSnapshot = captureCurrentComposerDraft()
    const pendingKey = queuedSubmissionKey(draftSnapshot, payload)
    const pending = pendingQueuedSubmissions.get(pendingKey)
    if (pending) return pending
    const mentions = sentMentions(payload.text, editorRef)
    const dispatch = dispatchPayload(payload, sendFn)
    if (dispatch.type === 'blocked') return false
    if (dispatch.type === 'sent') {
      linkMentionedChangeRequests(
        mentions,
        (dispatch.completion ?? Promise.resolve()).then(
          () => true,
          () => false,
        ),
      )
      if (clearOnSubmit) markAttachmentsSubmitted(payload.attachments)
      finishSuccessfulSubmission(payload)
      if (dispatch.completion) {
        const completion = dispatch.completion.catch((cause: unknown) => {
          const disposition = onSendFailure?.(cause) ?? { kind: 'retain' as const }
          if (clearOnSubmit && disposition.kind === 'restore') {
            unmarkAttachmentsSubmitted(payload.attachments)
            const limitReason = restoreFailedSendDraft(
              payload,
              disposition.contextKey === undefined
                ? draftSnapshot.activeDraftContextKey
                : disposition.contextKey,
              selectedWagglePreset,
              useComposerStore.getState().lexicalEditor ?? editorRef.current,
            )
            if (limitReason) onToast?.(attachmentLimitMessage(limitReason))
          }
          if (clearOnSubmit && disposition.kind === 'discard') {
            unmarkAttachmentsSubmitted(payload.attachments)
            discardPreparedAttachments(payload.attachments)
          }
          if (disposition.kind === 'restore' && disposition.notice) {
            onToast?.(disposition.notice)
            if (disposition.unexpected) logShownSendFailure(cause)
            else logExpectedSendRefusal(cause)
            return
          }
          throw cause
        })
        consumeSendResult(completion)
      }
      return true
    }
    const result = dispatch.completion.then(
      (accepted) => {
        if (accepted === false) return false
        if (clearOnSubmit) markAttachmentsSubmitted(payload.attachments)
        finishSuccessfulSubmission(payload, draftSnapshot)
        return true
      },
      () => false,
    )
    pendingQueuedSubmissions.set(pendingKey, result)
    linkMentionedChangeRequests(mentions, result)
    // A Follow-up edit waits for this: acknowledgement clears the draft that submitted it.
    // `result` settles to false on a refusal and never rejects.
    void trackComposerSubmission(draftSnapshot.activeDraftContextKey, result)
    void result.then(() => {
      if (pendingQueuedSubmissions.get(pendingKey) === result) {
        pendingQueuedSubmissions.delete(pendingKey)
      }
    })
    return result
  }

  function finishSuccessfulSubmission(
    payload: AgentSendPayload,
    draftSnapshot?: ComposerDraftSnapshot,
  ) {
    if (recordHistory && payload.text) pushHistory(payload.text)
    if (clearOnSubmit) clearComposerInput(draftSnapshot)
  }

  function handleSubmit(text?: string, background = false) {
    return submitPayload(
      { text: (text ?? input).trim(), attachments, ...waggleInvocation(selectedWagglePreset) },
      background && onSendInBackground ? onSendInBackground : onSend,
    )
  }

  function sendComposed(text: string) {
    const state = useComposerStore.getState()
    return submitPayload({
      text,
      attachments: state.attachments,
      ...waggleInvocation(state.selectedWagglePreset),
    })
  }

  function submitCurrentDraft() {
    const state = useComposerStore.getState()
    void submitPayload({
      text: state.input.trim(),
      attachments: state.attachments,
      ...waggleInvocation(state.selectedWagglePreset),
    })
  }

  return {
    input,
    projectPath,
    canSend: canSend({
      input,
      attachments,
      disabled,
      hasPreparingTextAttachment,
      selectedModel,
      requiresText,
      parallelAttempts,
    }),
    handleSubmit,
    sendComposed,
    submitCurrentDraft,
  }
}
