import type { PreparedAttachment } from '@shared/types/agent'
import type { ModelAttachmentCapabilities } from '@shared/utils/attachment-limits'
import { useRef, useState } from 'react'
import { withFinally } from '@/shared/lib/async-outcome'
import { captureComposerFocusReturn } from '../lib/composer-focus-return'
import { FILE_ATTACHMENT_INTAKE_HOST } from '../lib/file-attachment-intake-host'
import { isExternalFileDrag } from '../lib/queued-message-drag'
import {
  preparingAttachmentsIn,
  trackAttachmentPreparation,
  useComposerActivityStore,
} from '../state/composer-activity-store'
import { useComposerStore } from '../state/composer-store'
import { useComposerInputGuard } from './useComposerInputGuard'

const MAX_ATTACHMENTS = 5
const PASTED_IMAGE_NAME = 'pasted-image.png'
const CAPACITY_MESSAGE = `A message can include up to ${String(MAX_ATTACHMENTS)} attachments.`
const ATTACHMENT_FAILED_MESSAGE = 'Failed to prepare attachments.'

interface UseFileAttachmentParams {
  readonly disabled?: boolean
  readonly projectPath: string | null
  readonly attachments: readonly PreparedAttachment[]
  readonly preparingPendingCount: number
  readonly selectedModelCapabilities?: ModelAttachmentCapabilities
  readonly addAttachments: (attachments: PreparedAttachment[]) => void
  readonly setAttachmentError: (error: string | null) => void
  readonly onToast?: (message: string) => void
}

export interface UseFileAttachmentResult {
  readonly isDragOver: boolean
  readonly isAtCapacity: boolean
  readonly handleDragEnter: (event: React.DragEvent) => void
  readonly handleDragLeave: (event: React.DragEvent) => void
  readonly handleDragOver: (event: React.DragEvent) => void
  readonly handleDrop: (event: React.DragEvent) => Promise<void>
  readonly handleDropFiles: (files: readonly File[]) => Promise<void>
  /**
   * Takes a paste that carries files or a clipboard image, and answers whether it did. `false`
   * leaves the paste to the editor's text handling (ADR 0068).
   */
  readonly handlePaste: (event: ClipboardEvent) => boolean
  readonly handleAttachFiles: (event: React.ChangeEvent<HTMLInputElement>) => Promise<void>
}

/**
 * The flavours that mean a paste carries text: the three the editor's own paste handler inserts,
 * so a paste one of them serves is never consumed to read a clipboard image instead.
 */
const PASTE_TEXT_TYPES = ['text/plain', 'text/html', 'text/uri-list'] as const

/** The files a paste carries; a clipboard bitmap may arrive only as an item, never as a file. */
function pastedFiles(event: ClipboardEvent) {
  const clipboardData = event.clipboardData
  if (!clipboardData) return []
  const files = Array.from(clipboardData.files)
  if (files.length > 0) return files
  return Array.from(clipboardData.items)
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null)
}

function reportIntakeLoadError(
  err: unknown,
  params: UseFileAttachmentParams,
  isCurrentDraft: () => boolean,
) {
  const message = FILE_ATTACHMENT_INTAKE_HOST.ipcFailureMessage(err, ATTACHMENT_FAILED_MESSAGE)
  FILE_ATTACHMENT_INTAKE_HOST.logger.warn('Failed to prepare selected file attachments', {
    error: message,
  })
  if (!isCurrentDraft()) return
  params.setAttachmentError(message)
  params.onToast?.(message)
}

function resolveLiveCapacity(params: UseFileAttachmentParams) {
  const store = useComposerStore.getState()
  const existingAttachments = store.attachments.length > 0 ? store.attachments : params.attachments
  const preparingCount = Math.max(
    params.preparingPendingCount,
    preparingAttachmentsIn(
      useComposerActivityStore.getState().preparing,
      store.activeDraftContextKey,
    ).length,
  )
  const usedSlots = existingAttachments.length + preparingCount
  return {
    existingAttachments,
    usedSlots,
    remainingSlots: Math.max(0, MAX_ATTACHMENTS - usedSlots),
  }
}

async function startTrackedIntake(
  params: UseFileAttachmentParams,
  captureInputGuard: () => () => boolean,
  files: readonly File[] | null,
) {
  if (params.disabled || (files !== null && files.length === 0)) return
  const isCurrentDraft = captureInputGuard()
  const returnFocus = captureComposerFocusReturn()
  const live = resolveLiveCapacity(params)
  if (live.remainingSlots === 0) {
    params.setAttachmentError(CAPACITY_MESSAGE)
    params.onToast?.(CAPACITY_MESSAGE)
    returnFocus()
    return
  }
  const eligibleFiles = files ? files.slice(0, live.remainingSlots) : null
  const names = eligibleFiles ? eligibleFiles.map((file) => file.name) : [PASTED_IMAGE_NAME]
  const work = FILE_ATTACHMENT_INTAKE_HOST.loadIntake()
    .then((intake) => {
      if (!isCurrentDraft()) return
      const shared = {
        ...params,
        existingAttachments: live.existingAttachments,
        selectedModelCapabilities: params.selectedModelCapabilities,
        onToast: params.onToast,
        isCurrentDraft,
        returnFocus,
      }
      return eligibleFiles && files
        ? intake.validateAndAttachTrackedFiles(FILE_ATTACHMENT_INTAKE_HOST, {
            ...shared,
            files: eligibleFiles,
            overCapacity: files.length - eligibleFiles.length,
            usedSlotsBeforeBatch: live.usedSlots,
          })
        : intake.attachClipboardImageTracked(FILE_ATTACHMENT_INTAKE_HOST, shared)
    })
    .catch((err: unknown) => {
      reportIntakeLoadError(err, params, isCurrentDraft)
    })
  await trackAttachmentPreparation(work, names)
}

export function useFileAttachment(params: UseFileAttachmentParams) {
  const { disabled = false, attachments, preparingPendingCount } = params
  const [isDragOver, setIsDragOver] = useState(false)
  const dragCounterRef = useRef(0)
  const captureInputGuard = useComposerInputGuard(disabled)
  const isAtCapacity = attachments.length + preparingPendingCount >= MAX_ATTACHMENTS

  function handleDragEnter(event: React.DragEvent) {
    if (!isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    if (disabled) return
    dragCounterRef.current++
    setIsDragOver(true)
  }

  function handleDragLeave(event: React.DragEvent) {
    if (dragCounterRef.current === 0 && !isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) setIsDragOver(false)
  }

  function handleDragOver(event: React.DragEvent) {
    if (!isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    if (disabled || isAtCapacity) event.dataTransfer.dropEffect = 'none'
  }

  async function handleDropFiles(files: readonly File[]) {
    await startTrackedIntake(params, captureInputGuard, files)
  }

  async function handleDrop(event: React.DragEvent) {
    if (!isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    dragCounterRef.current = 0
    setIsDragOver(false)
    await startTrackedIntake(params, captureInputGuard, Array.from(event.dataTransfer.files))
  }

  function handlePaste(event: ClipboardEvent) {
    if (disabled) return false
    const files = pastedFiles(event)
    if (files.length > 0) {
      void startTrackedIntake(params, captureInputGuard, files)
      return true
    }
    const carriesText = PASTE_TEXT_TYPES.some(
      (type) => (event.clipboardData?.getData(type) ?? '').trim().length > 0,
    )
    if (carriesText) return false
    void startTrackedIntake(params, captureInputGuard, null)
    return true
  }

  async function handleAttachFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    await withFinally(
      () => startTrackedIntake(params, captureInputGuard, files),
      () => {
        event.target.value = ''
      },
    )
  }

  return {
    isDragOver,
    isAtCapacity,
    handleDragEnter,
    handleDragLeave,
    handleDragOver,
    handleDrop,
    handleDropFiles,
    handlePaste,
    handleAttachFiles,
  }
}
