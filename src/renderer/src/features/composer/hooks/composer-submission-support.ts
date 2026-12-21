import { MAX_ATTEMPTS_PER_GROUP, MIN_ATTEMPTS_PER_GROUP } from '@shared/constants/parallel-waggle'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import type { AgentSendPayload, PreparedAttachment } from '@shared/types/agent'
import type { WaggleInvocation, WagglePreset } from '@shared/types/waggle'
import {
  exceedsAttachmentTotalBytes,
  type ModelAttachmentCapabilities,
  modelAttachmentLimitError,
} from '@shared/utils/attachment-limits'
import { useComposerStore } from '../state/composer-store'

const SILENT_SUBMIT_BLOCK = { type: 'silent' } as const

export function attachmentLimitReason(attachments: readonly PreparedAttachment[]) {
  if (attachments.length > ATTACHMENT.MAX_COUNT) return 'count' as const
  if (exceedsAttachmentTotalBytes(attachments)) return 'size' as const
  return null
}

export function attachmentLimitMessage(reason: 'count' | 'size') {
  return reason === 'count'
    ? 'Your draft has too many attachments to send. Remove some before retrying.'
    : "Your draft's documents exceed the 20 MB attachment limit. Remove some before retrying."
}

interface SubmitBlockInput {
  readonly payload: AgentSendPayload
  readonly disabled?: boolean
  readonly requiresText: boolean
  readonly selectedModel: string | undefined
  readonly selectedModelCapabilities?: ModelAttachmentCapabilities
  /** A Parallel Waggle names its own models, so the composer's single model is not needed. */
  readonly modelOptional?: boolean
}

export interface ComposerDraftSnapshot {
  readonly activeDraftContextKey: string | null
  readonly input: string
  readonly attachmentIds: readonly string[]
  readonly wagglePresetId: string | null
}

export function captureCurrentComposerDraft() {
  const state = useComposerStore.getState()
  return {
    activeDraftContextKey: state.activeDraftContextKey,
    input: state.input,
    attachmentIds: state.attachments.map((attachment) => attachment.id),
    wagglePresetId: state.selectedWagglePreset?.id ?? null,
  }
}

export function isCurrentComposerDraft(snapshot: ComposerDraftSnapshot) {
  const state = useComposerStore.getState()
  return (
    state.activeDraftContextKey === snapshot.activeDraftContextKey &&
    state.input === snapshot.input &&
    state.selectedWagglePreset?.id === (snapshot.wagglePresetId ?? undefined) &&
    state.attachments.length === snapshot.attachmentIds.length &&
    state.attachments.every((attachment, index) => attachment.id === snapshot.attachmentIds[index])
  )
}

export function clearInactiveComposerDraft(snapshot: ComposerDraftSnapshot) {
  if (!snapshot.activeDraftContextKey) return
  const state = useComposerStore.getState()
  const draft = state.scopedDrafts[snapshot.activeDraftContextKey]
  if (
    !draft ||
    draft.input !== snapshot.input ||
    draft.wagglePreset?.id !== (snapshot.wagglePresetId ?? undefined) ||
    draft.attachments.length !== snapshot.attachmentIds.length ||
    !draft.attachments.every((attachment, index) => attachment.id === snapshot.attachmentIds[index])
  ) {
    return
  }
  state.clearScopedDraft(snapshot.activeDraftContextKey)
}

export function queuedSubmissionKey(snapshot: ComposerDraftSnapshot, payload: AgentSendPayload) {
  return JSON.stringify({
    context: snapshot.activeDraftContextKey,
    input: snapshot.input,
    attachments: snapshot.attachmentIds,
    wagglePresetId: snapshot.wagglePresetId,
    submittedText: payload.text,
  })
}

export function callAsPromise<Result>(action: () => Promise<Result> | Result) {
  try {
    return Promise.resolve(action())
  } catch (error) {
    return Promise.reject(error)
  }
}

export function getSubmitBlock({
  payload,
  disabled,
  requiresText,
  selectedModel,
  selectedModelCapabilities,
  modelOptional = false,
}: SubmitBlockInput) {
  if (requiresText && !payload.text) return SILENT_SUBMIT_BLOCK
  if (disabled || (!payload.text && payload.attachments.length === 0)) return SILENT_SUBMIT_BLOCK
  const attachmentLimit = attachmentLimitReason(payload.attachments)
  if (attachmentLimit) return toastSubmitBlock(attachmentLimitMessage(attachmentLimit))
  if (!modelOptional && !selectedModel?.trim()) {
    return toastSubmitBlock('Select a model in Settings before sending.')
  }
  if (selectedModelCapabilities && payload.attachments.length > 0) {
    const modelRefusal = modelAttachmentLimitError({
      model: selectedModelCapabilities,
      attachments: payload.attachments,
      promptText: payload.text,
    })
    if (modelRefusal !== null) return toastSubmitBlock(modelRefusal)
  }
  return null
}

function toastSubmitBlock(message: string) {
  return { type: 'toast' as const, message }
}

interface CanSendInput {
  readonly input: string
  readonly attachments: readonly PreparedAttachment[]
  readonly disabled?: boolean
  readonly hasPreparingTextAttachment: boolean
  readonly selectedModel: string | undefined
  readonly requiresText: boolean
  /** The attempts of a Parallel Waggle, which replace the single model; null in any other mode. */
  readonly parallelAttempts?: number | null
}

export function canSend({
  input,
  attachments,
  disabled,
  hasPreparingTextAttachment,
  selectedModel,
  requiresText,
  parallelAttempts = null,
}: CanSendInput) {
  const hasSubmitContent = requiresText
    ? input.trim().length > 0
    : input.trim().length > 0 || attachments.length > 0

  return (
    hasSubmitContent &&
    !disabled &&
    !hasPreparingTextAttachment &&
    !attachmentLimitReason(attachments) &&
    (parallelAttempts === null
      ? Boolean(selectedModel?.trim())
      : parallelAttempts >= MIN_ATTEMPTS_PER_GROUP && parallelAttempts <= MAX_ATTEMPTS_PER_GROUP)
  )
}

/** The Sequential Waggle a message carries: its Pair, as this message changed it. */
export function waggleInvocation(preset: WagglePreset | null) {
  if (!preset) return {}
  const waggle: WaggleInvocation = {
    presetId: preset.id,
    presetName: preset.name,
    source: 'user',
    config: preset.config,
  }
  return { waggle }
}
