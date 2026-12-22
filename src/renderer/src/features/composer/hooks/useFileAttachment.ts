import type { PreparedAttachment } from '@shared/types/agent'
import {
  type ModelAttachmentCapabilities,
  modelMaxImagesPerMessage,
  modelSupportsImageInput,
} from '@shared/utils/attachment-limits'
import { useRef, useState } from 'react'
import { withFinally } from '@/shared/lib/async-outcome'
import { captureComposerFocusReturn } from '../lib/composer-focus-return'
import {
  attachClipboardImageFromShell,
  CAPACITY_MESSAGE,
  MAX_ATTACHMENTS,
  preflightImageFileRefusal,
  prepareAndAttach,
  reportAttachmentError,
  reportRefusal,
} from '../lib/file-attachment-intake'
import { isExternalFileDrag } from '../lib/queued-message-drag'
import { useComposerInputGuard } from './useComposerInputGuard'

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

export function useFileAttachment({
  disabled = false,
  projectPath,
  attachments,
  preparingPendingCount,
  selectedModelCapabilities,
  addAttachments,
  setAttachmentError,
  onToast,
}: UseFileAttachmentParams) {
  const [isDragOver, setIsDragOver] = useState(false)
  const dragCounterRef = useRef(0)
  const captureInputGuard = useComposerInputGuard(disabled)

  const usedSlots = attachments.length + preparingPendingCount
  const remainingSlots = Math.max(0, MAX_ATTACHMENTS - usedSlots)
  const isAtCapacity = remainingSlots === 0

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
    if (dragCounterRef.current === 0) {
      setIsDragOver(false)
    }
  }

  function handleDragOver(event: React.DragEvent) {
    if (!isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    if (disabled || isAtCapacity) {
      event.dataTransfer.dropEffect = 'none'
    }
  }

  async function validateAndAttach(files: readonly File[]) {
    if (disabled) return
    if (files.length === 0) return
    if (isAtCapacity) {
      reportRefusal(CAPACITY_MESSAGE, setAttachmentError, onToast)
      return
    }
    const candidateFiles = files.slice(0, remainingSlots)
    const imageRefusal = preflightImageFileRefusal(
      selectedModelCapabilities,
      attachments,
      candidateFiles,
    )
    if (imageRefusal !== null) {
      reportRefusal(imageRefusal, setAttachmentError, onToast)
      return
    }
    await prepareAndAttach({
      projectPath,
      files: candidateFiles,
      overCapacity: Math.max(0, files.length - remainingSlots),
      existingAttachments: attachments,
      usedSlotsBeforeBatch: usedSlots,
      selectedModelCapabilities,
      addAttachments,
      setAttachmentError,
      onToast,
      isCurrentDraft: captureInputGuard(),
      returnFocus: captureComposerFocusReturn(),
    })
  }

  async function handleDropFiles(files: readonly File[]) {
    await validateAndAttach(files).catch((err: unknown) => {
      reportAttachmentError(err, setAttachmentError, onToast)
    })
  }

  async function handleDrop(event: React.DragEvent) {
    if (!isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    dragCounterRef.current = 0
    setIsDragOver(false)
    await handleDropFiles(Array.from(event.dataTransfer.files))
  }

  function attachClipboardImage() {
    if (disabled) return
    if (isAtCapacity) {
      reportRefusal(CAPACITY_MESSAGE, setAttachmentError, onToast)
      return
    }
    if (selectedModelCapabilities && !modelSupportsImageInput(selectedModelCapabilities)) {
      reportRefusal(
        `${selectedModelCapabilities.name} does not support image attachments.`,
        setAttachmentError,
        onToast,
      )
      return
    }
    const maxImages = modelMaxImagesPerMessage(selectedModelCapabilities)
    const existingImages = attachments.filter((item) => item.kind === 'image').length
    if (selectedModelCapabilities && maxImages !== undefined && existingImages + 1 > maxImages) {
      reportRefusal(
        `${selectedModelCapabilities.name} accepts at most ${String(maxImages)} image${maxImages === 1 ? '' : 's'} per message.`,
        setAttachmentError,
        onToast,
      )
      return
    }
    void attachClipboardImageFromShell({
      existingAttachments: attachments,
      selectedModelCapabilities,
      addAttachments,
      isCurrentDraft: captureInputGuard(),
      returnFocus: captureComposerFocusReturn(),
      onToast,
      setAttachmentError,
    })
  }

  function handlePaste(event: ClipboardEvent) {
    if (disabled) return false
    const files = pastedFiles(event)
    if (files.length > 0) {
      void validateAndAttach(files)
      return true
    }
    const carriesText = PASTE_TEXT_TYPES.some(
      (type) => (event.clipboardData?.getData(type) ?? '').trim().length > 0,
    )
    if (carriesText) return false
    attachClipboardImage()
    return true
  }

  async function handleAttachFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    await withFinally(
      () =>
        validateAndAttach(files).catch((err: unknown) => {
          reportAttachmentError(err, setAttachmentError, onToast)
        }),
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
