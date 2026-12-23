import type { PreparedAttachment } from '@shared/types/agent'
import { SupportedModelId } from '@shared/types/brand'
import { catalogModel, useProviderStore } from '@/features/providers/state'
import {
  type PreparingComposerAttachment,
  preparingAttachmentsIn,
  useComposerActivityStore,
} from '../state/composer-activity-store'
import { useComposerStore } from '../state/composer-store'
import { useAutoTextAttachment } from './useAutoTextAttachment'
import { useComposerModel } from './useComposerModel'
import { type UseFileAttachmentResult, useFileAttachment } from './useFileAttachment'

interface UseComposerAttachmentsInput {
  readonly disabled?: boolean
  readonly projectPath: string | null
  readonly onToast?: (message: string) => void
}

export interface ComposerAttachmentsController {
  readonly attachments: readonly PreparedAttachment[]
  readonly attachmentError: string | null
  /** Files, images and context the Host is still preparing for the visible draft. */
  readonly preparingAttachments: readonly PreparingComposerAttachment[]
  readonly pendingTextAttachmentChips: ReturnType<
    typeof useAutoTextAttachment
  >['pendingTextAttachmentChips']
  readonly hasPreparingTextAttachment: boolean
  readonly checkAndConvertPaste: (pastedText: string, currentEditorText: string) => boolean
  readonly removeAttachment: (attachmentId: string) => void
  readonly removePendingTextAttachment: (operationId: string, attachmentId: string) => void
  readonly clearAttachmentError: () => void
  readonly fileAttachment: UseFileAttachmentResult
}

export function useComposerAttachments({
  projectPath,
  onToast,
  disabled,
}: UseComposerAttachmentsInput) {
  const attachments = useComposerStore((s) => s.attachments)
  const attachmentError = useComposerStore((s) => s.attachmentError)
  const activeDraftContextKey = useComposerStore((s) => s.activeDraftContextKey)
  const preparing = useComposerActivityStore((s) => s.preparing)
  const preparingAttachments = preparingAttachmentsIn(preparing, activeDraftContextKey)
  const setAttachmentError = useComposerStore((s) => s.setAttachmentError)
  const addAttachments = useComposerStore((s) => s.addAttachments)
  const removeAttachment = useComposerStore((s) => s.removeAttachment)
  const selectedModel = useComposerModel().model
  const providerModels = useProviderStore((state) => state.providerModels)
  const selectedModelCapabilities = selectedModel
    ? catalogModel(providerModels, SupportedModelId(selectedModel))
    : undefined
  const textAttachment = useAutoTextAttachment({
    ...(disabled === undefined ? {} : { disabled }),
    attachments,
    preparingCount: preparingAttachments.length,
    addAttachments,
    removeAttachment,
    setAttachmentError,
    ...(onToast === undefined ? {} : { onToast }),
  })
  const fileAttachment = useFileAttachment({
    ...(disabled === undefined ? {} : { disabled }),
    projectPath,
    attachments,
    // Anything still being prepared, a long paste included, holds its slot from the start, so a
    // second pick cannot pass the limit.
    preparingPendingCount: preparingAttachments.length,
    ...(selectedModelCapabilities === undefined ? {} : { selectedModelCapabilities }),
    addAttachments,
    setAttachmentError,
    ...(onToast === undefined ? {} : { onToast }),
  })

  return {
    attachments,
    attachmentError,
    preparingAttachments,
    pendingTextAttachmentChips: textAttachment.pendingTextAttachmentChips,
    hasPreparingTextAttachment: textAttachment.hasPreparingTextAttachment,
    checkAndConvertPaste: textAttachment.checkAndConvertPaste,
    removeAttachment,
    removePendingTextAttachment: textAttachment.removePendingTextAttachment,
    clearAttachmentError: () => setAttachmentError(null),
    fileAttachment,
  }
}
